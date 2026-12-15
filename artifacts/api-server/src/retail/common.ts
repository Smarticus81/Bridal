import { createHash, randomBytes } from "node:crypto";

import { sql } from "drizzle-orm";
import { z } from "zod";

export const key = z.string().regex(/^[a-f0-9]{64}$/);
export const id = z.number().int().positive().max(2147483647);
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const mint = () => randomBytes(32).toString("hex");
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function ensure<T>(
  value: T,
  message = "This item is unavailable.",
  status = 404,
): asserts value is NonNullable<T> {
  if (!value) throw new Problem(message, status);
}
export const active = sql`b.status in ('active','exhausted') and b.expires_at>now()`;
export const approved = sql`c.affirmative and c.purged_at is null and c.revoked_at is null and c.retention_expires_at>now()`;
export const visible = sql`l.shared and l.position is not null and s.status='ready' and ${approved} and ${active}`;
export const pollFrom = sql`retail_rooms r join lookbooks b on b.id=r.book_id join retail_looks l on r.id=l.room_id
 join dresses d on l.dress_id=d.id join couple_sessions s on s.id=l.session_id
 join consent_records c on c.session_id=s.id and c.lookbook_id=r.book_id
 join generated_assets a on a.session_id=s.id and a.asset_type='image'`;
