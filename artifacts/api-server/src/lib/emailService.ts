import { Resend } from "resend";
import { logger } from "./logger.js";
import { getAppBaseUrl, shareUrlForToken } from "./appUrl.js";

const resendApiKey = process.env.RESEND_API_KEY;
const fromEmail = process.env.EMAIL_FROM ?? "Glimpse <onboarding@resend.dev>";

const resend = resendApiKey ? new Resend(resendApiKey) : null;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function emailLayout(title: string, bodyHtml: string): string {
  const site = getAppBaseUrl();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#fcf8f1;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#fcf8f1;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border:1px solid #ded4c8;border-radius:0;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 8px;text-align:center;">
              <img src="${escapeHtml(site)}/glimpse/atelier-email.png" width="168" height="49" alt="Glimpse Bridal" style="display:block;margin:0 auto 20px;border:0;color:#12243d;" />
              <h1 style="margin:12px 0 0;font-size:26px;font-weight:500;color:#12243d;line-height:1.3;">${escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 32px 28px;font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.6;color:#364759;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 32px 24px;border-top:1px solid #ded4c8;text-align:center;font-family:system-ui,sans-serif;font-size:11px;color:#4b5d72;">
              <a href="${escapeHtml(site)}" style="color:#4b5d72;text-decoration:none;">${escapeHtml(site)}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function ctaButton(href: string, label: string): string {
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label);
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px auto 8px;">
    <tr>
      <td style="border-radius:0;background:#12243d;">
        <a href="${safeHref}" style="display:inline-block;padding:14px 28px;font-family:system-ui,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${safeLabel}</a>
      </td>
    </tr>
  </table>
  <p style="margin:12px 0 0;font-size:12px;color:#4b5d72;text-align:center;word-break:break-all;">
    <a href="${safeHref}" style="color:#4b5d72;">${safeHref}</a>
  </p>`;
}

async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  if (!resend) {
    logger.warn({ to, subject }, "RESEND_API_KEY not set - skipping email");
    return false;
  }
  try {
    const { error } = await resend.emails.send({ from: fromEmail, to, subject, html });
    if (error) {
      logger.error({ error, to, subject }, "Resend email failed");
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err, to, subject }, "Email send threw");
    return false;
  }
}

export async function sendSessionCreatedNotification(
  ownerEmail: string | null | undefined,
  session: { id: number; coupleName?: string | null },
  venue: { name: string },
): Promise<void> {
  // A password login identifies a shop but does not prove mailbox control.
  if (!ownerEmail || process.env.SHOP_AUTH_PROVIDER === "password") return;
  const couple = session.coupleName ? ` (${session.coupleName})` : "";
  const body = `<p>A new couple just started a session at <strong>${escapeHtml(venue.name)}</strong>${escapeHtml(couple)}.</p>
    <p>Session #${session.id} is now processing.</p>`;
  await sendEmail(
    ownerEmail,
    `New session at ${venue.name}`,
    emailLayout("New couple session", body),
  );
}

export async function sendGalleryReadyNotification(
  ownerEmail: string | null | undefined,
  session: { id: number; coupleName?: string | null; shareToken?: string | null },
  venue: { name: string },
): Promise<void> {
  // A password login identifies a shop but does not prove mailbox control.
  if (!ownerEmail || process.env.SHOP_AUTH_PROVIDER === "password") return;
  const couple = session.coupleName ?? "A couple";
  const url = shareUrlForToken(session.shareToken);
  const body = `<p>The gallery for <strong>${escapeHtml(couple)}</strong> at ${escapeHtml(venue.name)} is ready.</p>
    ${ctaButton(url, "View the gallery")}`;
  await sendEmail(
    ownerEmail,
    `Gallery ready - ${venue.name}`,
    emailLayout("A Glimpse gallery is ready", body),
  );
}

export async function sendGalleryToCouple(
  coupleEmail: string,
  session: { id: number; shareToken?: string | null; coupleName?: string | null },
  venue: { name: string },
): Promise<boolean> {
  const url = shareUrlForToken(session.shareToken);
  const greeting = session.coupleName
    ? escapeHtml(session.coupleName)
    : "there";
  const body = `<p>Hi ${greeting},</p>
    <p>Your Glimpse gallery at <strong>${escapeHtml(venue.name)}</strong> is ready to view.</p>
    ${ctaButton(url, "Open your gallery")}
    <p style="margin-top:20px;font-size:13px;color:#4b5d72;">Bookmark this email - the button above is your private link to view again anytime.</p>`;
  return sendEmail(
    coupleEmail,
    `Your Glimpse gallery at ${venue.name} is ready`,
    emailLayout("Your Glimpse gallery is ready", body),
  );
}

export async function sendRecoveryEmail(
  email: string,
  sessions: Array<{
    id: number;
    shareToken: string | null;
    coupleName: string | null;
    venueName: string;
    status: string;
    createdAt: Date | string;
  }>,
): Promise<boolean> {
  if (sessions.length === 0) return false;
  const rows = sessions
    .filter((s) => !!s.shareToken)
    .map((s) => {
      const url = shareUrlForToken(s.shareToken);
      const when = new Date(s.createdAt).toLocaleDateString();
      const label = escapeHtml(s.coupleName || `Gallery #${s.id}`);
      return `<tr>
        <td style="padding:10px 8px;border-bottom:1px solid #ded4c8;">${label}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #ded4c8;color:#666;">${escapeHtml(s.venueName)}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #ded4c8;color:#666;">${when}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #ded4c8;">
          <a href="${escapeHtml(url)}" style="color:#12243d;font-weight:600;text-decoration:none;">Open gallery</a>
        </td>
      </tr>`;
    })
    .join("");

  const body = `<p>Here are the Glimpse galleries we found for this email address:</p>
     <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;font-family:system-ui,sans-serif;font-size:14px;">
       <thead>
         <tr style="text-align:left;color:#666;">
           <th style="padding:8px;border-bottom:2px solid #ddd;">Couple</th>
           <th style="padding:8px;border-bottom:2px solid #ddd;">Venue</th>
           <th style="padding:8px;border-bottom:2px solid #ddd;">Date</th>
           <th style="padding:8px;border-bottom:2px solid #ddd;"></th>
         </tr>
       </thead>
       <tbody>${rows}</tbody>
     </table>
     <p style="color:#4b5d72;font-size:12px;">These links are private. If you did not request this email, you can ignore it.</p>`;

  return sendEmail(
    email,
    "Your Glimpse gallery links",
    emailLayout("Find your galleries", body),
  );
}


export async function sendShopSignInLink(email: string, token: string): Promise<boolean> {
  // A URL fragment keeps the credential out of HTTP requests and access logs.
  const link = getAppBaseUrl() + "/login#verify=" + token;
  const subject = "Your Glimpse sign-in link";
  const html = emailLayout("Open your bridal shop", `
    <p>Confirm your email to open your shop workspace. This link works once and expires in 15 minutes.</p>
    ${ctaButton(link, "Continue to Glimpse")}
    <p>If you didn’t request this link, ignore this email. Keep the link private.</p>
  `);
  if (!resend) return false;
  try {
    const { data, error } = await resend.emails.send({ from: fromEmail, to: email, subject, html });
    return Boolean(data?.id && !error);
  } catch {
    // Provider errors can contain the raw message and sign-in link.
    return false;
  }
}
