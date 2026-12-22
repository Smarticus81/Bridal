import { sql } from "drizzle-orm";
import { coupleSessionsTable } from "@workspace/db";

// A withdrawn fitting must stop serving immediately, even if object storage
// is unavailable. Historical gallery sessions have no bridal consent record.
export const fittingAccess = sql`not exists (
  select 1 from consent_records revoked
  where revoked.session_id=${coupleSessionsTable.id} and
  (not revoked.affirmative or revoked.revoked_at is not null
   or revoked.purged_at is not null or revoked.retention_expires_at<=now())
)`;
export const galleryOnly = sql`not exists (
  select 1 from consent_records c where c.session_id=${coupleSessionsTable.id}
)`;
