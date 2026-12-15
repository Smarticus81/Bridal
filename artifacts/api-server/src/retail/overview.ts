import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Personal engagement is only returned after opt-in. Shop metrics contain counts,
// never photo keys, personal room links or the contact info of anonymous visitors.
export async function overview(org: number) {
  const queries = {
    stores: sql`select v.id,v.name,v.slug,st.book_id book,coalesce(st.follow_up,false) follow,coalesce(st.hours_delay,48) delay,coalesce(st.address,'') address
 from venues v left join retail_stores st on st.shop_id=v.id where v.organization_id=${org} order by v.id`,
    books: sql`select b.id,b.shop_id shop,b.token,b.bride_name name,b.purpose,b.expires_at expires,b.credits_used used,
 (b.expires_at>now() and b.status in ('active','exhausted')) active,
 (select count(*)::int from retail_rooms where book_id=b.id) visitors from lookbooks b where organization_id=${org} order by id desc`,
    slots: sql`select sl.id,sl.shop_id shop,sl.starts,sl.minutes,sl.lead_id lead,e.email from retail_slots sl join venues v on v.id=sl.shop_id left join leads e on e.id=sl.lead_id where v.organization_id=${org} and sl.starts+sl.minutes*interval '1 minute'>now() order by starts`,
    clients: sql`with details as (
 select r.id room,b.shop_id shop,b.id book,s.couple_email email,r.preferences,r.source,max(s.created_at) latest,
 count(*)::int tried, coalesce(array_agg(d.id order by l.position) filter(where l.position is not null),'{}') favorites,
 coalesce(array_agg(d.style_name order by l.position) filter(where l.position is not null),'{}') styles,
 sum((select count(*) from retail_votes where session_id=l.session_id)+(select count(*) from reactions x join generated_assets a on a.id=x.generated_asset_id where a.session_id=s.id))::int votes
 from retail_rooms r join lookbooks b on b.id=r.book_id join retail_looks l on l.room_id=r.id join dresses d on d.id=l.dress_id
 join couple_sessions s on s.id=l.session_id join consent_records c on c.session_id=s.id and c.lookbook_id=r.book_id
 where b.organization_id=${org} and r.stylist_consent is not null and s.status='ready' and c.purged_at is null and c.revoked_at is null and c.retention_expires_at>now()
 group by r.id,b.id,s.couple_email)
 select * from details order by latest desc`,
    leads: sql`select e.id,e.name,e.email,e.shop_id shop,e.lookbook_id book,e.created_at created,sl.starts,sl.id slot,coalesce(d.stage,'requested') stage,
 coalesce(d.notes,'') notes,d.sale_cents amount,d.sold_at sold,d.sold_dress product,g.id dress,g.sku,g.style_name gown,coalesce(r.source,e.source) source
 from leads e left join retail_deals d on d.lead_id=e.id left join retail_slots sl on sl.lead_id=e.id
 left join couple_sessions s on s.id=e.session_id left join dresses g on g.organization_id=e.organization_id and s.style_id='dress:'||g.id
 left join retail_looks l on l.session_id=e.session_id left join retail_rooms r on r.id=l.room_id and r.stylist_consent is not null
 where e.organization_id=${org} order by e.created_at desc,e.id desc`,
    funnel: sql`select r.source,count(*)::int visits,count(*) filter(where exists(select from retail_looks l join couple_sessions s on s.id=l.session_id where l.room_id=r.id and s.status='ready'))::int engaged,
 count(*) filter(where exists(select from retail_looks l join leads e on e.session_id=l.session_id where l.room_id=r.id))::int requests
 from retail_rooms r join lookbooks b on b.id=r.book_id where b.organization_id=${org} group by r.source`,
    inventory: sql`select d.id,d.sku,d.style_name style,d.silhouette,d.neckline,d.fabric,d.price_cents price,d.status,count(s.id) filter(where s.status='ready')::int tried,count(l.position) filter(where exists(select from generated_assets a where a.session_id=s.id))::int saves
 from dresses d left join retail_looks l on l.dress_id=d.id left join couple_sessions s on s.id=l.session_id where d.organization_id=${org} group by d.id order by tried desc,d.style_name`,
    usage: sql`select o.credits_balance balance,o.plan,coalesce(o.billing_period_end>now() and o.plan in ('starter','growth'),false) paid,coalesce(u.alert_at,5) threshold,coalesce(u.continuity,false) continuity from organizations o left join retail_usage u on u.org_id=o.id where o.id=${org}`,
    messages: sql`select m.purpose,count(*) filter(where m.sent_at is not null)::int sent,count(*) filter(where m.sent_at is null and m.attempts>=5)::int failed from retail_outbox m join retail_rooms r on r.id=m.room_id join lookbooks b on b.id=r.book_id where b.organization_id=${org} group by m.purpose`,
  };
  return {
    ...Object.fromEntries(
      await Promise.all(Object.entries(queries).map(async ([k, q]) => [k, (await db.execute(q)).rows])),
    ),
    emailEnabled: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
    whatsappEnabled: !!(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_WHATSAPP_FROM &&
      process.env.TWILIO_WHATSAPP_TEMPLATE
    ),
    smsEnabled: !!(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM
    ),
  };
}
