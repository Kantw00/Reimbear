-- The key of each company, and the activity log.
--
-- Both tables follow the pattern of the first migration, and both are only ever added to: reimbear_app may read
-- and insert rows, and has no right to change or remove one.

-- The key that encrypts the secrets of a company, itself encrypted under a key derived from the master key, which
-- is not in the database. The application creates the row the first time the company needs its key.
CREATE TABLE app.company_key (
  company_id uuid PRIMARY KEY,
  wrapped_key text NOT NULL
);
ALTER TABLE app.company_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.company_key FORCE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON app.company_key
  FOR ALL TO reimbear_app
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
GRANT SELECT, INSERT ON app.company_key TO reimbear_app;

-- The activity log: one chain of events per company, numbered from 1 without a gap. Each event holds the hash of
-- the event before it (64 zeros for the first) and its own hash, which the application computes with a key that
-- is not in the database. The time is set by the application and kept to the millisecond, the precision at which
-- it is hashed.
CREATE TABLE app.audit_event (
  company_id uuid NOT NULL,
  seq bigint NOT NULL CHECK (seq >= 1),
  occurred_at timestamptz(3) NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  target_id text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (company_id, seq)
);
-- The history of the settings shows who joined in which team, among all else that a company ever did.
CREATE INDEX audit_event_joined_idx ON app.audit_event (company_id, occurred_at)
  WHERE action IN ('invitation.accepted', 'member.provisioned');
ALTER TABLE app.audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.audit_event FORCE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON app.audit_event
  FOR ALL TO reimbear_app
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
GRANT SELECT, INSERT ON app.audit_event TO reimbear_app;
