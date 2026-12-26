-- The business role writes to the one outbox, so that a change and its email or its job stay in one transaction.
--
-- It may insert there and nothing else: it reads back nothing, not even what it wrote, and it holds no right on any
-- other table of this schema. The outbox stays without row-level security, because its rows name no company.
GRANT USAGE ON SCHEMA auth TO reimbear_app;
GRANT INSERT ON auth.outbox TO reimbear_app;

-- A job names the receipt or the reading that it is about, and is handed to the job queue like an email.
ALTER TABLE auth.outbox
  DROP CONSTRAINT outbox_kind_check,
  ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('email', 'account-event', 'password-forgot', 'job'));
