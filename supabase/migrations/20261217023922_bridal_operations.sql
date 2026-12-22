-- Private schema only. Existing shop balances are preserved verbatim.
ALTER TABLE aislework.organizations ADD COLUMN pack_credits integer NOT NULL DEFAULT 0 CHECK(pack_credits>=0);
CREATE TABLE aislework.fitting_jobs (
  session_id integer PRIMARY KEY REFERENCES aislework.couple_sessions ON DELETE CASCADE,
  org_id integer NOT NULL REFERENCES aislework.organizations ON DELETE CASCADE,
  dress_id integer REFERENCES aislework.dresses ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','delivered','refunded')),
  pack_debit boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0,
  queued_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz, finished_at timestamptz, lease_until timestamptz, lease_id uuid,
  failure text, model text, renders integer, candidate_key text,
  CHECK ((state='running')=(lease_id IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX fitting_due ON aislework.fitting_jobs(due_at,org_id,session_id) WHERE state='queued';
CREATE INDEX fitting_leases ON aislework.fitting_jobs(lease_until) WHERE state='running';
CREATE INDEX fitting_recent ON aislework.fitting_jobs(org_id,started_at DESC NULLS LAST);
CREATE INDEX fitting_dress ON aislework.fitting_jobs(dress_id);
CREATE TABLE aislework.request_limits (
  bucket text PRIMARY KEY, expires_at timestamptz NOT NULL, requests integer NOT NULL,
  uploads text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX request_limits_expiry ON aislework.request_limits(expires_at);
CREATE TABLE aislework.worker_health (
  worker_id uuid PRIMARY KEY, seen_at timestamptz NOT NULL DEFAULT now(), working integer NOT NULL
);
CREATE TABLE aislework.storage_cleanup (
  object_key text PRIMARY KEY, enqueued_at timestamptz NOT NULL DEFAULT now(), attempts integer DEFAULT 0 NOT NULL,
  due_at timestamptz NOT NULL DEFAULT now()
);
DO $setup$
DECLARE item text;
BEGIN
  FOREACH item IN ARRAY ARRAY['fitting_jobs','request_limits','worker_health','storage_cleanup'] LOOP
    EXECUTE format('ALTER TABLE aislework.%I ENABLE ROW LEVEL SECURITY', item);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON aislework.%I TO aislework_api',item);
    EXECUTE format('CREATE POLICY shop_server ON aislework.%I FOR ALL TO aislework_api USING (true) WITH CHECK (true)',item);
  END LOOP;
END $setup$;
