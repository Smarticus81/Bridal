-- Additive migration for the private shop service. Run once as schema owner in one transaction.
CREATE TABLE aislework.retail_stores (
 shop_id int PRIMARY KEY REFERENCES aislework.venues ON DELETE CASCADE,
 book_id int UNIQUE REFERENCES aislework.lookbooks ON DELETE SET NULL,
 follow_up boolean NOT NULL DEFAULT false,
 address text NOT NULL DEFAULT '',
 hours_delay int NOT NULL DEFAULT 48 CHECK (hours_delay BETWEEN 1 AND 168)
);
CREATE TABLE aislework.retail_rooms (
 id serial PRIMARY KEY, book_id int NOT NULL REFERENCES aislework.lookbooks ON DELETE CASCADE,
 owner_hash text NOT NULL, preferences jsonb NOT NULL DEFAULT '{}',
 source text NOT NULL, stylist_consent timestamptz, email_consent timestamptz,
 confirmed_at timestamptz, unsubscribe_key text UNIQUE, poll_key text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(book_id,owner_hash)
);
CREATE TABLE aislework.retail_looks (
 session_id int PRIMARY KEY REFERENCES aislework.couple_sessions ON DELETE CASCADE,
 room_id int NOT NULL REFERENCES aislework.retail_rooms ON DELETE CASCADE,
 dress_id int NOT NULL REFERENCES aislework.dresses ON DELETE CASCADE,
 position int, shared boolean NOT NULL DEFAULT false
);
CREATE INDEX retail_room_looks ON aislework.retail_looks(room_id);
CREATE TABLE aislework.retail_votes (
 session_id int NOT NULL REFERENCES aislework.retail_looks ON DELETE CASCADE,
 voter text NOT NULL, PRIMARY KEY(session_id,voter)
);
CREATE TABLE aislework.retail_slots (
 id serial PRIMARY KEY, shop_id int NOT NULL REFERENCES aislework.venues ON DELETE CASCADE,
 starts timestamptz NOT NULL, minutes int NOT NULL CHECK(minutes BETWEEN 15 AND 240),
 lead_id int UNIQUE REFERENCES aislework.leads ON DELETE SET NULL,
 UNIQUE(shop_id,starts)
);
CREATE TABLE aislework.retail_deals (
 lead_id int PRIMARY KEY REFERENCES aislework.leads ON DELETE CASCADE,
 stage text NOT NULL CHECK(stage IN ('requested','contacted','booked','visited','won','lost')),
 sale_cents int CHECK(sale_cents>0), sold_dress int REFERENCES aislework.dresses ON DELETE SET NULL,
 sold_at timestamptz, notes text NOT NULL DEFAULT '', updated_at timestamptz DEFAULT now(),
 CHECK ((stage='won')=(sale_cents IS NOT NULL))
);
CREATE TABLE aislework.retail_outbox (
 id serial PRIMARY KEY, room_id int NOT NULL REFERENCES aislework.retail_rooms ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('confirm','reminder')), due_at timestamptz NOT NULL,
 attempts int NOT NULL DEFAULT 0, sent_at timestamptz, UNIQUE(room_id,purpose)
);
CREATE INDEX retail_pending ON aislework.retail_outbox(due_at) WHERE sent_at IS NULL;
CREATE TABLE aislework.retail_usage (
 org_id int PRIMARY KEY REFERENCES aislework.organizations ON DELETE CASCADE,
 continuity boolean NOT NULL DEFAULT false, alert_at int NOT NULL DEFAULT 5 CHECK(alert_at BETWEEN 1 AND 500)
);
CREATE INDEX retail_gown_looks ON aislework.retail_looks(dress_id);
CREATE INDEX retail_sold_gown ON aislework.retail_deals(sold_dress) WHERE sold_dress IS NOT NULL;
DO $retail$
DECLARE item text;
BEGIN
  FOREACH item IN ARRAY ARRAY['retail_stores','retail_rooms','retail_looks','retail_votes','retail_slots','retail_deals','retail_outbox','retail_usage'] LOOP
    EXECUTE format('ALTER TABLE aislework.%I ENABLE ROW LEVEL SECURITY', item);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON aislework.%I TO aislework_api',item);
    EXECUTE format('CREATE POLICY shop_server ON aislework.%I FOR ALL TO aislework_api USING (true) WITH CHECK (true)',item);
  END LOOP;
END $retail$;
GRANT USAGE ON SEQUENCE aislework.retail_slots_id_seq,aislework.retail_rooms_id_seq,aislework.retail_outbox_id_seq TO aislework_api;
