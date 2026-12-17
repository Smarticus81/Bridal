-- Existing appointments remain in room 1. The location row lock in retail/shop
-- serializes writes while the uniqueness constraint protects exact duplicates.
ALTER TABLE aislework.retail_slots ADD COLUMN fitting_room smallint NOT NULL DEFAULT 1
  CHECK(fitting_room between 1 and 32);
ALTER TABLE aislework.retail_slots ADD CONSTRAINT slots_by_room UNIQUE(shop_id,fitting_room,starts);
ALTER TABLE aislework.retail_slots DROP CONSTRAINT retail_slots_shop_id_starts_key;
CREATE INDEX fitting_calendar ON aislework.retail_slots(shop_id,starts);
CREATE INDEX fitting_request_page ON aislework.leads(organization_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS session_leads ON aislework.leads(session_id);
CREATE INDEX IF NOT EXISTS room_activity ON aislework.retail_rooms(book_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS appointments_by_venue ON aislework.venues(organization_id,id);
CREATE INDEX fitting_recent_outcomes ON aislework.fitting_jobs(finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX fitting_refund_audit ON aislework.credit_transactions(session_id) WHERE reason='session_refund';
CREATE TABLE aislework.service_incidents (
  kind text PRIMARY KEY,
  last_seen timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE aislework.service_incidents ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON aislework.service_incidents TO aislework_api;
CREATE POLICY shop_server ON aislework.service_incidents FOR ALL TO aislework_api USING (true) WITH CHECK (true);
