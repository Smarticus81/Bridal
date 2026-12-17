import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { active, approved, ensure, hash, id, key, mint, Problem, pollFrom, visible } from "./common";
const request = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    source: z.enum(["invite", "website", "social", "qr", "store"]).default("invite"),
  }),
  z.object({
    action: z.literal("save"),
    preferences: z.object({
      shape: z.string().max(40),
      neckline: z.string().max(40),
      fabric: z.string().max(40),
      budget: z.number().int().min(0).max(1000000),
    }),
    stylist: z.boolean(),
    follow: z.boolean(),
  }),
  z.object({ action: z.literal("rank"), sessions: z.array(id).max(1000) }),
  z.object({ action: z.literal("share"), enabled: z.boolean() }),
  z.object({ action: z.literal("request"), session: id }),
  z.object({ action: z.literal("book"), session: id, slot: id, name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("cancel"), slot: id }),
]);
export async function room(raw: unknown) {
  const { token, owner } = z.object({ token: z.string().min(16).max(160), owner: key }).parse(raw);
  const cmd = request.parse(raw);
  return db.transaction(async (tx) => {
    const [book] = (
      await tx.execute<{
        id: number;
        shop_id: number;
        organization_id: number;
        address: string;
        follow_up: boolean;
      }>(sql`
 select b.id,b.shop_id,b.organization_id,coalesce(st.address,'') address,coalesce(st.follow_up,false) follow_up from lookbooks b
 left join retail_stores st on st.shop_id=b.shop_id where b.token=${token} and ${active} for share of b`)
    ).rows;
    ensure(book, "Ask your stylist for an active link.");
    const digest = hash(owner);
    if (cmd.action === "open")
      await tx.execute(sql`insert into retail_rooms(book_id,owner_hash,source)
 select ${book.id},${digest},${cmd.source} where not exists(select from retail_rooms where book_id=${book.id} and owner_hash=${digest}) on conflict do nothing`);
    const [r] = (
      await tx.execute<{ id: number; email_consent: Date | null }>(
        sql`select id,email_consent from retail_rooms where book_id=${book.id} and owner_hash=${digest} for update`,
      )
    ).rows;
    ensure(r);
    if (cmd.action === "save") {
      if (cmd.follow && !book.follow_up) throw new Problem("This shop has paused follow-ups.");
      if (!cmd.follow || !r.email_consent)
        await tx.execute(sql`delete from retail_outbox where room_id=${r.id}`);
      await tx.execute(sql`update retail_rooms set preferences=${JSON.stringify(cmd.preferences)}::jsonb,updated_at=now(),
   stylist_consent=case when ${cmd.stylist} then coalesce(stylist_consent,now()) end,
   email_consent=case when ${cmd.follow} then coalesce(email_consent,now()) end,
   confirmed_at=case when ${cmd.follow} then confirmed_at end,
   unsubscribe_key=case when ${cmd.follow} then coalesce(unsubscribe_key,${mint()}) end where id=${r.id}`);
    }
    if (cmd.action === "rank") {
      const ids = cmd.sessions;
      const { rows } = await tx.execute(
        sql`select s.id from retail_looks l join couple_sessions s on s.id=l.session_id join consent_records c on c.session_id=s.id where l.room_id=${r.id} and s.id=any(${sql.param(ids)}::int[]) and s.status='ready' and ${approved}`,
      );
      if (rows.length !== ids.length) throw new Problem("Refresh your looks and try again.", 409);
      await tx.execute(
        sql`update retail_looks set position=array_position(${sql.param(ids)}::int[],session_id),shared=shared and session_id=any(${sql.param(ids)}::int[]) where room_id=${r.id}`,
      );
    }
    if (cmd.action === "share") {
      const { rows } = await tx.execute(
        sql`update retail_looks set shared=${cmd.enabled} where room_id=${r.id} and position is not null returning session_id`,
      );
      if (cmd.enabled && !rows.length) throw new Problem("Save a favorite first.");
      await tx.execute(sql`update retail_rooms set poll_key=${cmd.enabled ? mint() : null} where id=${r.id}`);
    }
    if (cmd.action === "book" || cmd.action === "request") {
      const [look] = (
        await tx.execute<{
          couple_email: string;
        }>(sql`select s.couple_email from retail_looks l join couple_sessions s on l.session_id=s.id join consent_records c on c.session_id=s.id and c.lookbook_id=${book.id}
  where l.session_id=${cmd.session} and l.room_id=${r.id} and s.status='ready' and ${approved} for update of s`)
      ).rows;
      ensure(look);
      const existing = await tx.execute(
        sql`select sl.id from retail_slots sl join leads e on e.id=sl.lead_id join retail_looks l on e.session_id=l.session_id where l.room_id=${r.id} and sl.starts>now()`,
      );
      if (existing.rows.length)
        throw new Problem("You already have a fitting. Cancel it before choosing a new time.", 409);
      let lead = (
        await tx.execute<{ id: number }>(
          sql`select id from leads where session_id=${cmd.session} and lookbook_id=${book.id} order by id desc limit 1`,
        )
      ).rows[0];
      if (!lead)
        lead = (
          await tx.execute<{ id: number }>(
            sql`insert into leads(organization_id,shop_id,lookbook_id,session_id,email,name,source) values(${book.organization_id},${book.shop_id},${book.id},${cmd.session},${look.couple_email},${cmd.action === "book" ? cmd.name : null},${cmd.action === "book" ? "calendar" : "remote_flow"}) returning id`,
          )
        ).rows[0];
      ensure(lead);
      if (cmd.action === "book") {
        await tx.execute(sql`update leads set name=${cmd.name} where id=${lead.id}`);
        const booked = await tx.execute(
          sql`update retail_slots set lead_id=${lead.id} where id=${cmd.slot} and shop_id=${book.shop_id} and starts>now() and lead_id is null returning id`,
        );
        if (!booked.rows.length) throw new Problem("That time just filled. Please choose another.", 409);
        const deal = await tx.execute(
          sql`insert into retail_deals(lead_id,stage) values(${lead.id},'booked') on conflict(lead_id) do update set stage='booked',updated_at=now() where retail_deals.stage in ('requested','contacted','booked') returning lead_id`,
        );
        if (!deal.rows.length) throw new Problem("Please contact the shop to arrange your next visit.", 409);
      }
    }
    if (cmd.action === "cancel") {
      const released = await tx.execute<{ id: number }>(
        sql`update retail_slots sl set lead_id=null from leads e join retail_looks l on e.session_id=l.session_id where e.id=sl.lead_id and l.room_id=${r.id} and sl.id=${cmd.slot} and sl.starts>now() returning e.id`,
      );
      const lead = released.rows[0];
      ensure(lead);
      await tx.execute(
        sql`update retail_deals set stage='requested',updated_at=now() where lead_id=${lead.id} and stage='booked'`,
      );
    }
    // Only the holder of this private room key can retrieve the original look capabilities.
    const [profile] = (
      await tx.execute(
        sql`select preferences,stylist_consent is not null stylist,email_consent is not null follow,confirmed_at is not null confirmed,poll_key poll from retail_rooms where id=${r.id}`,
      )
    ).rows;
    const looks = (
      await tx.execute(sql`select l.session_id id,l.dress_id dress,d.style_name style,l.position,l.shared,s.share_token token,s.status,
 exists(select from leads where session_id=s.id) requested,
 (select object_key from generated_assets where session_id=s.id and asset_type='image' limit 1) image,
 (select count(*)::int from retail_votes where session_id=s.id) votes
 from retail_looks l join dresses d on d.id=l.dress_id join couple_sessions s on s.id=l.session_id join consent_records c on c.session_id=s.id and c.lookbook_id=${book.id}
 where l.room_id=${r.id} and ${approved} order by l.position nulls last,s.id desc`)
    ).rows;
    if (book.follow_up && profile?.follow && looks.some((l) => l.status === "ready")) {
      await tx.execute(
        sql`insert into retail_outbox(room_id,purpose,due_at) values(${r.id},'confirm',now()) on conflict do nothing`,
      );
    }
    const slots = (
      await tx.execute(sql`select distinct on(sl.starts,sl.minutes) sl.id,sl.starts,sl.minutes,sl.lead_id is not null mine from retail_slots sl
 left join leads e on e.id=sl.lead_id left join retail_looks l on l.session_id=e.session_id
 where sl.shop_id=${book.shop_id} and sl.starts>now() and (sl.lead_id is null or l.room_id=${r.id}) order by sl.starts,sl.minutes,mine desc,sl.id`)
    ).rows;
    return { ...profile, looks, slots, shopAddress: book.address, followAvailable: book.follow_up };
  });
}

export async function ballot(raw: unknown) {
  const data = z
    .object({
      action: z.enum(["read", "vote"]),
      poll: key,
      voter: key,
      session: id.optional(),
      love: z.boolean().optional(),
    })
    .parse(raw);
  const voter = hash(data.voter);
  if (data.action === "vote") {
    if (!data.session || data.love === undefined) throw new Problem("Choose a look.");
    if (data.love)
      await db.execute(
        sql`insert into retail_votes(session_id,voter) select l.session_id,${voter} from ${pollFrom} where r.poll_key=${data.poll} and l.session_id=${data.session} and ${visible} on conflict do nothing`,
      );
    else
      await db.execute(
        sql`delete from retail_votes v using retail_rooms r, retail_looks l where r.id=l.room_id and l.session_id=v.session_id and r.poll_key=${data.poll} and v.voter=${voter} and v.session_id=${data.session}`,
      );
  }
  const { rows } =
    await db.execute(sql`select l.session_id id,d.style_name style,(select count(*)::int from retail_votes where session_id=l.session_id) votes,exists(select from retail_votes where session_id=l.session_id and voter=${voter}) voted
 from ${pollFrom} where r.poll_key=${data.poll} and ${visible} order by l.position`);
  ensure(rows.length, "This shared collection is no longer available.");
  return { looks: rows };
}
