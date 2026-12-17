import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getAppBaseUrl } from "../lib/appUrl";
import { emailLayout } from "../lib/emailService";
import { rateLimit } from "../lib/rateLimit";
import { logger } from "../lib/logger";
import { active, ensure, key, Problem, hash } from "./common";
const email = z.string().email().max(254);
const mobile = z.string().regex(/^\+[1-9]\d{7,14}$/);
function escapeHtml(v: string) {
  return v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
async function mail(to: string, subject: string, text: string, nonce: string) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM)
    throw new Problem("Email delivery is offline. Copy the invitation instead.", 503);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: "Bearer " + RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": nonce,
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: email.parse(to),
      subject,
      text,
      html: emailLayout(
        subject,
        '<p style="overflow-wrap:anywhere">' +
          text
            .split("\n")
            .map((line) =>
              line.startsWith("https://")
                ? '<a style="color:#254763" href="' + escapeHtml(line) + '">' + escapeHtml(line) + "</a>"
                : escapeHtml(line),
            )
            .join("<br>") +
          "</p>",
      ),
    }),
  });
  if (!response.ok)
    throw new Problem("Email provider did not accept delivery. Check the sender settings.", 502);
}
export async function sendInvite(org: number, c: { channel: string; book: number; to: string }) {
  const [b] = (
    await db.execute<{ token: string; name: string; plan: string }>(
      sql`select b.token,v.name,case when o.billing_period_end>now() then o.plan end plan from lookbooks b join venues v on v.id=b.shop_id join organizations o on o.id=b.organization_id where b.id=${c.book} and b.organization_id=${org} and ${active}`,
    )
  ).rows;
  ensure(b);
  b.name = b.name.replace(/[\r\n]/g, " ");
  const url = getAppBaseUrl() + "/try/" + b.token;
  const text =
    "Your virtual fitting at " +
    b.name +
    "\n" +
    url +
    "\nChoose a gown, try it on and reserve a time.\nWatch the two short guides\n" +
    getAppBaseUrl() +
    "/bride-guide";
  if (
    !await rateLimit("invite:" + org, 40, 3600000) ||
    !await rateLimit("invite-to:" + hash(c.to.toLowerCase()), 5, 3600000)
  )
    throw new Problem("Too many invitations. Try later.", 429);
  // Free, self-service accounts cannot relay unsolicited email or spend the shop's messaging budget.
  if (!["starter", "growth"].includes(b.plan))
    throw new Problem(
      "Use your messaging app on the trial. Provider delivery requires an active shop subscription.",
      403,
    );
  if (c.channel === "email")
    await mail(
      c.to,
      "Your private bridal lookbook",
      text,
      "invite-" + hash(org + ":" + c.book + ":" + c.to + ":" + Math.floor(Date.now() / 300000)),
    );
  else {
    const {
      TWILIO_ACCOUNT_SID: sid,
      TWILIO_AUTH_TOKEN: auth,
      TWILIO_FROM: from,
      TWILIO_WHATSAPP_FROM: wa,
      TWILIO_WHATSAPP_TEMPLATE: template,
    } = process.env;
    const whatsapp = c.channel === "whatsapp";
    if (!sid || !auth || (!whatsapp && !from) || (whatsapp && (!wa || !template)))
      throw new Problem("Open your messaging app or connect a messaging sender.", 503);
    const phone = mobile.parse(c.to);
    const body = new URLSearchParams(
      whatsapp
        ? {
            To: "whatsapp:" + phone,
            From: "whatsapp:" + wa,
            ContentSid: template!,
            ContentVariables: JSON.stringify({
              "1": b.name,
              "2": url,
              "3": getAppBaseUrl() + "/bride-guide",
            }),
          }
        : { To: phone, From: from!, Body: text + "\nReply STOP to opt out." },
    );
    const resp = await fetch(
      "https://api.twilio.com/2010-04-01/Accounts/" + encodeURIComponent(sid) + "/Messages.json",
      {
        method: "POST",
        signal: AbortSignal.timeout(12000),
        headers: { Authorization: "Basic " + Buffer.from(sid + ":" + auth).toString("base64") },
        body,
      },
    );
    if (!resp.ok)
      throw new Problem("Messaging provider declined this invitation. Check sender and recipient.", 502);
  }
  return { accepted: true };
}
export async function subscription(raw: unknown) {
  const c = z.object({ action: z.enum(["confirm", "stop"]), key }).parse(raw);
  await db.transaction(async (tx) => {
    const [room] = (
      await tx.execute<{ id: number; hours_delay: number }>(
        sql`select r.id,st.hours_delay from retail_rooms r join lookbooks b on b.id=r.book_id join retail_stores st on st.shop_id=b.shop_id where r.unsubscribe_key=${c.key} and r.email_consent is not null for update of r`,
      )
    ).rows;
    if (!room) {
      if (c.action === "stop") return;
      throw new Problem("This request has expired.");
    }
    if (c.action === "stop") {
      await tx.execute(
        sql`update retail_rooms set confirmed_at=null,email_consent=null,unsubscribe_key=null where id=${room.id}`,
      );
      await tx.execute(sql`delete from retail_outbox where room_id=${room.id}`);
    } else {
      await tx.execute(
        sql`update retail_rooms set confirmed_at=coalesce(confirmed_at,now()) where id=${room.id}`,
      );
      await tx.execute(
        sql`insert into retail_outbox(room_id,purpose,due_at) values(${room.id},'reminder',now()+${room.hours_delay}*interval '1 hour') on conflict do nothing`,
      );
    }
  });
  return { ok: true };
}
type Notice = {
  id: number;
  purpose: string;
  unsubscribe_key: string;
  couple_email: string;
  name: string;
  token: string;
};
export async function deliverDue() {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return;
  for (let i = 0; i < 10; i++) {
    // Atomic lease across replicas. Retries use the same provider idempotency key.
    const [n] = (
      await db.execute<Notice>(sql`with next as (
  select o.id,o.purpose,r.unsubscribe_key,s.couple_email,v.name,b.token from retail_outbox o
  join retail_rooms r on r.id=o.room_id join lookbooks b on b.id=r.book_id
  join venues v on v.id=b.shop_id join retail_stores st on st.shop_id=v.id
  join lateral (select s.couple_email from retail_looks l join couple_sessions s on s.id=l.session_id
   join consent_records c on c.session_id=s.id where l.room_id=r.id and s.status='ready' and c.revoked_at is null and c.purged_at is null and c.retention_expires_at>now() limit 1) s on true
  where o.sent_at is null and o.attempts<5 and o.due_at<=now() and ${active} and st.follow_up and r.email_consent is not null
  and (o.purpose='confirm' or r.confirmed_at is not null)
  and (o.purpose<>'confirm' or r.confirmed_at is null)
  and not exists(select from leads e where e.lookbook_id=b.id and e.email=s.couple_email)
  order by o.due_at limit 1 for update of o skip locked)
  update retail_outbox m set attempts=attempts+1,due_at=now()+interval '15 minutes' from next n where m.id=n.id returning n.*`)
    ).rows;
    if (!n) break;
    n.name = n.name.replace(/[\r\n]/g, " ");
    const link = getAppBaseUrl() + "/preferences#" + n.unsubscribe_key;
    const confirm = n.purpose === "confirm";
    try {
      await mail(
        n.couple_email,
        confirm ? "Confirm your fitting reminder" : "Revisit your bridal collection",
        (confirm
          ? "Confirm one email reminder for your fitting at " +
            n.name +
            ". If you didn’t request it, ignore this email.\n" +
            link
          : "Ready to see your favorite gowns at " +
            n.name +
            "? Open your collection to choose a fitting time.\n" +
            getAppBaseUrl() +
            "/try/" +
            n.token) +
          "\n\nStop reminders\n" +
          link +
          "?stop",
        "fitting-" + n.id,
      );
      await db.execute(sql`update retail_outbox set sent_at=now() where id=${n.id}`);
    } catch {
      logger.warn({ noticeId: n.id }, "Fitting email deferred");
    }
  }
}
