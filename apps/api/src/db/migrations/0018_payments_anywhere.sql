-- Paying people in any country: accounts without an IBAN, a batch with a list beside the file for the bank, and one in
-- which everybody is paid another way, for which the company needs no account of its own.

-- The end of an account, which is all that others see of it. Some countries have numbers of seven digits or fewer, and
-- at most half of one is shown.
ALTER TABLE app.bank_account
  DROP CONSTRAINT bank_account_iban_end_check,
  ADD CONSTRAINT bank_account_iban_end_check CHECK (char_length(iban_end) BETWEEN 1 AND 4);

-- Null when nobody is paid from an account of the company. With both kinds, the file of the batch is a ZIP that holds
-- the one for the bank and the list: they are downloaded, kept and erased together.
ALTER TABLE app.payment_batch
  ALTER COLUMN account_id DROP NOT NULL,
  DROP CONSTRAINT payment_batch_file_kind_check,
  ADD CONSTRAINT payment_batch_file_kind_check CHECK (file_kind IN ('pain.001', 'csv', 'pain.001+csv')),
  -- Whether numbers in the list have an apostrophe in front, which whoever types them leaves out. Written once, with
  -- the file: reading the list again to learn it would take its key.
  ADD COLUMN has_apostrophes boolean NOT NULL DEFAULT false;

-- In a batch with both kinds: paid from the list, and not by the file for the bank.
ALTER TABLE app.payment
  ADD COLUMN in_list boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT payment_in_list_check CHECK (NOT in_list OR (account_id IS NOT NULL AND NOT by_hand));

-- As before, and a batch can be without an account that pays it.
CREATE OR REPLACE FUNCTION app.guard_payment_batch() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  payer record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'prepared' THEN
      RAISE EXCEPTION 'A batch starts as prepared' USING ERRCODE = 'RB016';
    END IF;
    -- app.guard_payment then lets nobody in who is paid from an account.
    IF NEW.account_id IS NULL THEN
      RETURN NEW;
    END IF;
    -- The lock makes this wait for a change of the account that is not committed yet, and then see it.
    SELECT a.owner_id, a.state, a.held_at INTO payer
    FROM app.bank_account AS a
    WHERE a.company_id = NEW.company_id AND a.id = NEW.account_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The account that pays this batch does not exist' USING ERRCODE = '23503';
    END IF;
    IF payer.owner_id IS NOT NULL OR payer.state <> 'confirmed' OR payer.held_at IS NOT NULL THEN
      RAISE EXCEPTION 'A batch is paid from the confirmed account of the company' USING ERRCODE = 'RB016';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.state <> 'prepared' AND (
    (NEW.state, NEW.closed_by, NEW.closed_at, NEW.not_executed_confirmed)
      IS DISTINCT FROM (OLD.state, OLD.closed_by, OLD.closed_at, OLD.not_executed_confirmed)
    OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason
      AND NOT (app.is_erasing(TG_RELID) AND NEW.cancel_reason IS NULL AND NEW.file_encrypted = '')
  )
  THEN
    RAISE EXCEPTION 'A batch that was reimbursed or cancelled stays so' USING ERRCODE = 'RB016';
  END IF;
  -- Without it, a batch whose file has left could be cancelled as if the bank had never had it.
  IF OLD.first_downloaded_at IS NOT NULL
    AND (NEW.first_downloaded_at, NEW.downloaded_by) IS DISTINCT FROM (OLD.first_downloaded_at, OLD.downloaded_by)
  THEN
    RAISE EXCEPTION 'The first download of a batch is kept' USING ERRCODE = 'RB016';
  END IF;
  IF NEW.state = 'cancelled' AND OLD.first_downloaded_at IS NULL AND NEW.first_downloaded_at IS NOT NULL THEN
    RAISE EXCEPTION 'The file of a cancelled batch is not downloaded' USING ERRCODE = 'RB016';
  END IF;
  IF NEW.state = 'cancelled' AND OLD.state <> 'cancelled' AND OLD.first_downloaded_at IS NOT NULL
    AND (NEW.not_executed_confirmed AND NEW.cancel_reason ~ '\S') IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Cancelling a downloaded batch takes a reason, and that the bank did not execute it'
      USING ERRCODE = 'RB016';
  END IF;
  RETURN NEW;
END
$$;

-- As before, and nobody is paid to an account by a batch that no account pays.
CREATE OR REPLACE FUNCTION app.guard_payment() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  batch record;
  account record;
BEGIN
  SELECT b.state, b.first_downloaded_at, b.account_id INTO batch
  FROM app.payment_batch AS b
  WHERE b.company_id = NEW.company_id AND b.id = NEW.batch_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The batch of this payment does not exist' USING ERRCODE = '23503';
  END IF;
  IF batch.state <> 'prepared' OR batch.first_downloaded_at IS NOT NULL THEN
    RAISE EXCEPTION 'A payment joins a batch that is prepared, before its file is downloaded' USING ERRCODE = 'RB016';
  END IF;
  IF batch.account_id IS NULL AND NOT NEW.by_hand AND NEW.amount > 0 THEN
    RAISE EXCEPTION 'Without an account of the company, everybody is paid another way' USING ERRCODE = 'RB016';
  END IF;

  IF NEW.account_id IS NOT NULL THEN
    -- As the reference does, this finds the accounts of the person who is paid only.
    SELECT a.state, a.held_at INTO account
    FROM app.bank_account AS a
    WHERE a.company_id = NEW.company_id AND a.id = NEW.account_id AND a.owner_id = NEW.person_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The person who is paid has no such account' USING ERRCODE = '23503';
    END IF;
    IF account.state <> 'confirmed' OR account.held_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only a confirmed account that is not held is paid' USING ERRCODE = 'RB016';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
