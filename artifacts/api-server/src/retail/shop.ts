import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { id, ensure, Problem } from "./common";
import { overview } from "./overview";
import { features, tags } from "./tags";
import { sendInvite } from "./delivery";
import { rateLimit } from "../lib/rateLimit";

const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("overview"),
    page: z.number().int().min(0).max(100000).default(0),
    clientsPage: z.number().int().min(0).max(100000).default(0),
    search: z.string().trim().max(128).default(""),
    stage: z.enum(["", "requested", "contacted", "booked", "visited", "won", "lost"]).default(""),
  }),
  z.object({
    action: z.literal("store"),
    shop: id,
    book: id.nullable(),
    address: z.string().trim().max(250),
    follow: z.boolean(),
    delay: z.number().int().min(1).max(168),
  }),
  z.object({
    action: z.literal("slot"),
    shop: id,
    starts: z.string().datetime(),
    fittingRoom: z.number().int().min(1).max(32).default(1),
    minutes: z.number().int().min(15).max(240),
    count: z.number().int().min(1).max(12),
  }),
  z.object({ action: z.literal("removeSlot"), slot: id }),
  z.object({ action: z.literal("release"), slot: id }),
  z.object({ action: z.literal("revoke"), book: id }),
  z.object({
    action: z.literal("usage"),
    continuity: z.boolean(),
    threshold: z.number().int().min(1).max(500),
  }),
  z.object({ action: z.literal("tags"), dress: id }),
  features.extend({
    action: z.literal("editGown"),
    dress: id,
    price: z.number().int().nonnegative().max(100000000).nullable(),
    status: z.enum(["special_order", "in_stock", "discontinued"]),
  }),
  z.object({
    action: z.literal("invite"),
    book: id,
    channel: z.enum(["email", "sms", "whatsapp"]),
    to: z.string().trim().max(254),
    permission: z.literal(true),
  }),
  z.object({
    action: z.literal("deal"),
    lead: id,
    stage: z.enum(["requested", "contacted", "booked", "visited", "won", "lost"]),
    amount: id.nullable(),
    product: id.nullable(),
    notes: z.string().trim().max(2000),
  }),
]);
export async function shop(raw: unknown, org: number, admin: boolean) {
  const c = command.parse(raw);
  if (c.action === "overview") return overview(org, c);
  if (c.action === "usage" || c.action === "store")
    ensure(admin, "Your shop administrator manages these settings.", 403);
  if (c.action === "tags") {
    if (!(await rateLimit("tag:" + org, 300, 3600000))) throw new Problem("Try again later.", 429);
    const [row] = (
      await db.execute<{ object_key: string }>(
        sql`select m.object_key from dresses d join dress_media m on m.dress_id=d.id where d.organization_id=${org} and d.id=${c.dress} and m.coverage='front' order by m.id limit 1`,
      )
    ).rows;
    ensure(row, "Upload a front photo first.");
    return tags(row.object_key);
  }
  if (c.action === "invite") return sendInvite(org, c);
  await db.transaction(async (tx) => {
    if (c.action === "store" || c.action === "slot") {
      ensure(
        (await tx.execute(sql`select from venues where id=${c.shop} and organization_id=${org} for update`))
          .rows.length,
      );
    }
    if (c.action === "store") {
      if (c.book)
        ensure(
          (
            await tx.execute(
              sql`select from lookbooks where id=${c.book} and organization_id=${org} and shop_id=${c.shop} and purpose='open_catalog' and expires_at>now() and status='active' for share`,
            )
          ).rows.length,
          "Select an active open catalog for this location.",
        );
      await tx.execute(
        sql`insert into retail_stores(shop_id,book_id,address,follow_up,hours_delay) values(${c.shop},${c.book},${c.address},${c.follow},${c.delay}) on conflict(shop_id) do update set book_id=excluded.book_id,address=excluded.address,follow_up=excluded.follow_up,hours_delay=excluded.hours_delay`,
      );
    } else if (c.action === "slot") {
      if (Date.parse(c.starts) <= Date.now()) throw new Problem("Choose a future time.");
      const overlap = await tx.execute(
        sql`select from retail_slots where shop_id=${c.shop} and fitting_room=${c.fittingRoom} and starts < ${c.starts}::timestamptz+${c.minutes * c.count}*interval '1 minute' and starts+minutes*interval '1 minute'>${c.starts}::timestamptz limit 1`,
      );
      if (overlap.rows.length)
        throw new Problem("This room is already in use. Choose a different room or time.", 409);
      await tx.execute(
        sql`insert into retail_slots(shop_id,fitting_room,starts,minutes) select ${c.shop},${c.fittingRoom},${c.starts}::timestamptz+i*${c.minutes}*interval '1 minute',${c.minutes} from generate_series(0,${c.count - 1}) i`,
      );
    } else if (c.action === "removeSlot" || c.action === "release") {
      const [slot] = (
        await tx.execute<{ lead_id: number | null }>(
          sql`select sl.lead_id from retail_slots sl join venues v on v.id=sl.shop_id where v.organization_id=${org} and sl.id=${c.slot} for update of sl`,
        )
      ).rows;
      ensure(slot);
      if (c.action === "release" && slot.lead_id) {
        await tx.execute(sql`update retail_slots set lead_id=null where id=${c.slot}`);
        await tx.execute(
          sql`update retail_deals set stage='requested',updated_at=now() where lead_id=${slot.lead_id} and stage='booked'`,
        );
      } else if (c.action === "removeSlot" && !slot.lead_id)
        await tx.execute(sql`delete from retail_slots where id=${c.slot}`);
      else throw new Problem("This time changed. Refresh the calendar.", 409);
    } else if (c.action === "usage") {
      await tx.execute(
        sql`insert into retail_usage(org_id,continuity,alert_at) values(${org},${c.continuity},${c.threshold}) on conflict(org_id) do update set continuity=excluded.continuity,alert_at=excluded.alert_at`,
      );
    } else if (c.action === "revoke") {
      ensure(
        (
          await tx.execute(
            sql`update lookbooks set status='revoked' where organization_id=${org} and id=${c.book} returning id`,
          )
        ).rows.length,
      );
    } else if (c.action === "editGown") {
      ensure(
        (
          await tx.execute(
            sql`update dresses set silhouette=${c.silhouette},neckline=${c.neckline},fabric=${c.fabric},price_cents=${c.price},status=${c.status} where id=${c.dress} and organization_id=${org} returning id`,
          )
        ).rows.length,
      );
    } else if (c.action === "deal") {
      ensure(
        (await tx.execute(sql`select from leads where id=${c.lead} and organization_id=${org} for update`))
          .rows.length,
      );
      const won = c.stage === "won";
      if (won && (!c.amount || !c.product))
        throw new Problem("Choose a gown and enter a positive sale amount.");
      if (won)
        ensure(
          (await tx.execute(sql`select from dresses where organization_id=${org} and id=${c.product}`)).rows
            .length,
        );
      await tx.execute(sql`insert into retail_deals(lead_id,stage,notes,sale_cents,sold_dress,sold_at)
   values(${c.lead},${c.stage},${c.notes},${won ? c.amount : null},${won ? c.product : null},${won ? new Date() : null})
   on conflict(lead_id) do update set stage=excluded.stage,notes=excluded.notes,sale_cents=excluded.sale_cents,sold_dress=excluded.sold_dress,
   sold_at=case when excluded.stage='won' then coalesce(retail_deals.sold_at,now()) end,updated_at=now()`);
    }
  });
  return { ok: true };
}
