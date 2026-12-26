-- A refused sign-in can now leave work: a new link for someone who has not confirmed their address yet.
--
-- The list also holds `job`, which other migrations add, so that this one takes no kind away.
ALTER TABLE auth.outbox
  DROP CONSTRAINT outbox_kind_check,
  ADD CONSTRAINT outbox_kind_check
    CHECK (kind IN ('email', 'account-event', 'password-forgot', 'job', 'refused-sign-in'));
