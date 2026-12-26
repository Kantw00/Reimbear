-- What must happen after a change is committed: an email to send, or work that ends in emails.
--
-- A row is written in the transaction of the change, so the two exist together or not at all, and is handed over
-- afterwards. It belongs to no company: an email can be for a person who has none yet, and the passes that hand rows
-- over read all of them. Whom a row is for and what it says are in the payload, which the application encrypts under
-- a key that is not in the database, because it holds links that open accounts.
CREATE TABLE auth.outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('email', 'account-event', 'password-forgot')),
  payload_encrypted text NOT NULL,
  -- The highest leaves first: what somebody waits for does not queue behind the notices that others caused.
  priority smallint NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX outbox_pending ON auth.outbox (next_attempt_at) WHERE dispatched_at IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.outbox TO reimbear_auth;
