-- Apply after the private shop schema. No login is linked by matching a
-- contact address, and private credentials can never claim an existing shop.
ALTER TABLE aislework.owner_credentials
  ADD COLUMN organization_id integer NOT NULL UNIQUE REFERENCES aislework.organizations(id) ON DELETE CASCADE,
  ADD COLUMN recovery_hash text NOT NULL UNIQUE;
ALTER TABLE aislework.owner_sessions
  ADD COLUMN credential_id integer REFERENCES aislework.owner_credentials(id) ON DELETE CASCADE;
CREATE INDEX owner_sessions_credential ON aislework.owner_sessions(credential_id);
