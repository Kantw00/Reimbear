-- What follows the review of a report, for the role reimbear_app: the accounting export and the payment. Also the look
-- of a company and the reading of receipts.
--
-- The rules of the tables before these hold here too: every reference has the company, and also the person where both
-- rows must be of one person. Amounts are whole numbers in the smallest unit of their currency.

-- ---------------------------------------------------------------------------------------------------------------------
-- Bank accounts
-- ---------------------------------------------------------------------------------------------------------------------

-- An account is never changed: a new one is entered, and replaces the older one once someone else confirms it.
CREATE TABLE app.bank_account (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  -- Null for the account of the company itself.
  owner_id uuid,
  -- The name, the IBAN and the address.
  details_encrypted text NOT NULL,
  iban_end text NOT NULL CHECK (char_length(iban_end) = 4),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'confirmed', 'replaced', 'refused')),
  entered_by uuid NOT NULL,
  -- Who confirmed or refused it.
  decided_by uuid,
  decided_at timestamptz,
  -- Of a confirmed account: a newer one was refused, and its owner may have left this one. It is not paid until someone
  -- says that it is still right, which empties this, or until a new account takes its place.
  held_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, entered_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, decided_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  -- Whoever takes over the session of a person cannot send their money elsewhere alone.
  CONSTRAINT bank_account_someone_else_check CHECK (decided_by <> owner_id AND decided_by <> entered_by),
  CONSTRAINT bank_account_decision_check CHECK (
    CASE state
      WHEN 'pending' THEN num_nonnulls(decided_by, decided_at) = 0
      -- By a newer account, whether or not this one was ever confirmed.
      WHEN 'replaced' THEN num_nonnulls(decided_by, decided_at) IN (0, 2)
      ELSE num_nonnulls(decided_by, decided_at) = 2
    END
  )
);
CREATE UNIQUE INDEX bank_account_confirmed_key ON app.bank_account (company_id, owner_id) NULLS NOT DISTINCT
  WHERE state = 'confirmed';
CREATE UNIQUE INDEX bank_account_pending_key ON app.bank_account (company_id, owner_id) NULLS NOT DISTINCT
  WHERE state = 'pending';

-- ---------------------------------------------------------------------------------------------------------------------
-- Accounting exports
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.export (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  number bigint NOT NULL,
  -- The entries as they were written: every file is made from them. Empty once they were erased.
  entries_encrypted bytea NOT NULL,
  entry_count integer NOT NULL CHECK (entry_count > 0),
  first_entry bigint NOT NULL,
  last_entry bigint NOT NULL,
  total bigint NOT NULL,
  -- What was asked, to tell a repeated request from another one with the same id.
  body_sha256 bytea NOT NULL CHECK (octet_length(body_sha256) = 32),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, number),
  FOREIGN KEY (company_id, created_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  -- The numbers of the entries have no gap.
  CONSTRAINT export_entries_check CHECK (last_entry - first_entry + 1 = entry_count)
);

-- The key is what makes an expense be exported once, whatever the code does.
CREATE TABLE app.export_item (
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  export_id uuid NOT NULL,
  entry_number bigint NOT NULL,
  PRIMARY KEY (company_id, expense_id),
  UNIQUE (company_id, entry_number),
  FOREIGN KEY (company_id, expense_id) REFERENCES app.expense (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, export_id) REFERENCES app.export (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX export_item_export_idx ON app.export_item (company_id, export_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.payment_batch (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  number bigint NOT NULL,
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'reimbursed', 'cancelled')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  execute_on date NOT NULL,
  -- The account that pays.
  account_id uuid NOT NULL,
  file_kind text NOT NULL CHECK (file_kind IN ('pain.001', 'csv')),
  -- The file is kept, not made again: a bank recognises a second one by its message id. Empty once it was erased, which
  -- takes `cancel_reason` too.
  file_encrypted bytea NOT NULL,
  file_sha256 bytea NOT NULL CHECK (octet_length(file_sha256) = 32),
  body_sha256 bytea NOT NULL CHECK (octet_length(body_sha256) = 32),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Who marked it as reimbursed or cancelled it.
  closed_by uuid,
  closed_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) BETWEEN 1 AND 500),
  -- Whoever cancelled it said that the bank did not execute its file.
  not_executed_confirmed boolean NOT NULL DEFAULT false,
  first_downloaded_at timestamptz,
  downloaded_by uuid,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, number),
  FOREIGN KEY (company_id, account_id) REFERENCES app.bank_account (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, created_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, closed_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, downloaded_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT payment_batch_closed_check CHECK (
    num_nonnulls(closed_by, closed_at) = (CASE state WHEN 'prepared' THEN 0 ELSE 2 END)
    AND (state = 'cancelled' OR (cancel_reason IS NULL AND NOT not_executed_confirmed))
  ),
  CONSTRAINT payment_batch_downloaded_check CHECK (num_nonnulls(first_downloaded_at, downloaded_by) IN (0, 2))
);

-- What one person gets in a batch, for all their reports in it.
CREATE TABLE app.payment (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  person_id uuid NOT NULL,
  account_id uuid,
  amount bigint NOT NULL CHECK (amount >= 0),
  -- Paid another way: in the batch, not in its file.
  by_hand boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, person_id),
  UNIQUE (company_id, batch_id, person_id),
  FOREIGN KEY (company_id, batch_id) REFERENCES app.payment_batch (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, person_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  -- Only to an account of the person who is paid.
  FOREIGN KEY (company_id, account_id, person_id) REFERENCES app.bank_account (company_id, id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT payment_account_check CHECK (account_id IS NOT NULL OR by_hand OR amount = 0)
);

-- The reports of a payment. The person is in both references, so nobody is paid for someone else's report.
CREATE TABLE app.payment_item (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  report_id uuid NOT NULL,
  person_id uuid NOT NULL,
  -- Negative for a reversal.
  amount bigint NOT NULL,
  -- When its batch was cancelled: the report can be paid again.
  released_at timestamptz,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, payment_id, person_id) REFERENCES app.payment (company_id, id, person_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (company_id, report_id, person_id) REFERENCES app.report (company_id, id, owner_id) ON DELETE RESTRICT
);
-- What keeps a report out of a second batch, whatever the code does.
CREATE UNIQUE INDEX payment_item_live_key ON app.payment_item (company_id, report_id) WHERE released_at IS NULL;
CREATE INDEX payment_item_payment_idx ON app.payment_item (company_id, payment_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- The look of a company
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.company_look (
  company_id uuid PRIMARY KEY,
  draft jsonb,
  published jsonb,
  published_at timestamptz,
  published_by uuid,
  -- 0 until something is published.
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  FOREIGN KEY (company_id, published_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT company_look_published_check CHECK (published IS NULL OR num_nonnulls(published_at, published_by) = 2)
);

CREATE TABLE app.look_asset (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('logo-light', 'logo-dark', 'icon', 'welcome')),
  -- It starts with the id of the company.
  object_key text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  -- It counts in the storage of the company.
  byte_size integer NOT NULL CHECK (byte_size > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, object_key)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- The reading of receipts
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.reading_settings (
  company_id uuid PRIMARY KEY,
  provider text NOT NULL DEFAULT 'anthropic' CHECK (provider IN ('anthropic')),
  -- Null where the company has not given a key of its own.
  key_encrypted text,
  key_end text CHECK (char_length(key_end) = 4),
  state text NOT NULL DEFAULT 'off' CHECK (state IN ('off', 'untested', 'working', 'refused', 'no-credit')),
  monthly_token_limit bigint NOT NULL DEFAULT 10000000 CHECK (monthly_token_limit >= 0),
  daily_per_person integer NOT NULL DEFAULT 50 CHECK (daily_per_person >= 0),
  set_by uuid,
  set_at timestamptz,
  tested_at timestamptz,
  FOREIGN KEY (company_id, set_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT reading_settings_key_check CHECK (num_nonnulls(key_encrypted, key_end) IN (0, 2))
);

CREATE TABLE app.reading (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running', 'done', 'failed')),
  reason text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider text NOT NULL CHECK (provider IN ('anthropic')),
  -- What was proposed, with its doubts.
  fields jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, receipt_id),
  FOREIGN KEY (company_id, receipt_id) REFERENCES app.receipt (company_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX reading_open_key ON app.reading (company_id, receipt_id) WHERE state IN ('waiting', 'running');
CREATE INDEX reading_receipt_idx ON app.reading (company_id, receipt_id);

-- The tokens that each reading reserved and spent. A reading goes with its receipt and this row stays, else deleting
-- receipts would give a budget back: its id is therefore not a reference.
CREATE TABLE app.reading_use (
  company_id uuid NOT NULL,
  reading_id uuid NOT NULL,
  person_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  reserved_tokens integer NOT NULL CHECK (reserved_tokens >= 0),
  -- Null until the provider says it.
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  PRIMARY KEY (company_id, reading_id),
  FOREIGN KEY (company_id, person_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX reading_use_at_idx ON app.reading_use (company_id, at);

-- An expense keeps a reading of its own receipt. The reference alone would say nothing about one without a receipt.
ALTER TABLE app.expense
  ADD CONSTRAINT expense_reading_fkey FOREIGN KEY (company_id, reading_id, receipt_id)
    REFERENCES app.reading (company_id, id, receipt_id) ON DELETE RESTRICT,
  ADD CONSTRAINT expense_reading_receipt_check CHECK (reading_id IS NULL OR receipt_id IS NOT NULL);

-- ---------------------------------------------------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------------------------------------------------

-- What was exported and what was paid is written once.
GRANT SELECT, INSERT ON app.export, app.export_item, app.payment TO reimbear_app;
GRANT SELECT, INSERT ON app.bank_account, app.payment_batch, app.payment_item, app.reading, app.reading_use
  TO reimbear_app;
GRANT UPDATE (state, decided_by, decided_at, held_at) ON app.bank_account TO reimbear_app;
GRANT UPDATE (
  state, closed_by, closed_at, cancel_reason, not_executed_confirmed, first_downloaded_at, downloaded_by
) ON app.payment_batch TO reimbear_app;
GRANT UPDATE (released_at) ON app.payment_item TO reimbear_app;
GRANT UPDATE (state, reason, attempts, fields, finished_at) ON app.reading TO reimbear_app;
GRANT UPDATE (input_tokens, output_tokens) ON app.reading_use TO reimbear_app;
GRANT SELECT, INSERT, UPDATE ON app.company_look, app.reading_settings TO reimbear_app;
GRANT SELECT, INSERT, DELETE ON app.look_asset TO reimbear_app;

-- ---------------------------------------------------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------------------------------------------------

-- The pattern of the first migration, for each table above.
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'bank_account', 'export', 'export_item', 'payment_batch', 'payment', 'payment_item', 'company_look', 'look_asset',
    'reading_settings', 'reading', 'reading_use'
  ] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY company_isolation ON app.%I FOR ALL TO reimbear_app
         USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)
         WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)',
      name
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- What the database refuses by itself
-- ---------------------------------------------------------------------------------------------------------------------

-- As in the migration before, these functions run as the role that makes the change, and a row that names one they
-- cannot see is refused at once (23503): the reference could accept it later without it having been judged.

-- RB016 for a bank account: it is entered as pending, someone decides on it once, and a newer one replaces it. One that
-- was refused or replaced never becomes payable again: the person enters it anew. Only a confirmed one is held, and let
-- go again.
CREATE FUNCTION app.guard_bank_account() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' OR NEW.held_at IS NOT NULL THEN
      RAISE EXCEPTION 'A bank account starts as pending' USING ERRCODE = 'RB016';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.state <> OLD.state AND (OLD.state, NEW.state) NOT IN (
    ('pending', 'confirmed'), ('pending', 'refused'), ('pending', 'replaced'), ('confirmed', 'replaced')
  ) THEN
    RAISE EXCEPTION 'A bank account cannot go from % to %', OLD.state, NEW.state USING ERRCODE = 'RB016';
  END IF;
  -- One that was replaced while it was pending must not look confirmed either.
  IF (NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at)
    AND NOT (OLD.state = 'pending' AND NEW.state IN ('confirmed', 'refused'))
  THEN
    RAISE EXCEPTION 'Who decided on a bank account, and when, is written with the decision and kept'
      USING ERRCODE = 'RB016';
  END IF;
  IF NEW.held_at IS DISTINCT FROM OLD.held_at AND NOT (OLD.state = 'confirmed' AND NEW.state = 'confirmed') THEN
    RAISE EXCEPTION 'Only a confirmed bank account is held' USING ERRCODE = 'RB016';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_bank_account BEFORE INSERT OR UPDATE ON app.bank_account
  FOR EACH ROW EXECUTE FUNCTION app.guard_bank_account();

-- RB016: a batch is paid from a confirmed account of the company that is not held, and goes from prepared to reimbursed
-- or to cancelled, once. After its file was downloaded, the bank may have it: cancelling it takes someone who says why,
-- and that the bank did not execute it. The file of a cancelled batch does not leave for the first time. The reason
-- goes with the file, once app.erase takes both.
CREATE FUNCTION app.guard_payment_batch() RETURNS trigger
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
CREATE TRIGGER guard_payment_batch BEFORE INSERT OR UPDATE ON app.payment_batch
  FOR EACH ROW EXECUTE FUNCTION app.guard_payment_batch();

-- RB016 for a payment: it joins a batch that is prepared and whose file has not left, and goes to an account that is
-- confirmed at this moment, and not held.
CREATE FUNCTION app.guard_payment() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  batch record;
  account record;
BEGIN
  SELECT b.state, b.first_downloaded_at INTO batch
  FROM app.payment_batch AS b
  WHERE b.company_id = NEW.company_id AND b.id = NEW.batch_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The batch of this payment does not exist' USING ERRCODE = '23503';
  END IF;
  IF batch.state <> 'prepared' OR batch.first_downloaded_at IS NOT NULL THEN
    RAISE EXCEPTION 'A payment joins a batch that is prepared, before its file is downloaded' USING ERRCODE = 'RB016';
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
CREATE TRIGGER guard_payment BEFORE INSERT ON app.payment
  FOR EACH ROW EXECUTE FUNCTION app.guard_payment();

-- RB016 for the reports of a batch: they join it while it is prepared and its file has not left, once they were
-- exported, for exactly their total and in their currency. They are released once it is cancelled.
CREATE FUNCTION app.guard_payment_item() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  paid record;
  batch record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'A report that was released is not taken back' USING ERRCODE = 'RB016';
  END IF;

  -- The locks make this wait for a change that is not committed yet, and then see it: the report first, as everywhere.
  IF TG_OP = 'INSERT' THEN
    SELECT r.state, r.total, r.currency INTO paid
    FROM app.report AS r
    WHERE r.company_id = NEW.company_id AND r.id = NEW.report_id AND r.owner_id = NEW.person_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The person who is paid has no such report' USING ERRCODE = '23503';
    END IF;
  END IF;
  SELECT b.state, b.currency, b.first_downloaded_at INTO batch
  FROM app.payment AS p
  JOIN app.payment_batch AS b ON b.company_id = p.company_id AND b.id = p.batch_id
  WHERE p.company_id = NEW.company_id AND p.id = NEW.payment_id
  FOR SHARE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The payment of this report does not exist' USING ERRCODE = '23503';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF batch.state <> 'cancelled' THEN
      RAISE EXCEPTION 'A report is released when its batch is cancelled' USING ERRCODE = 'RB016';
    END IF;
    RETURN NEW;
  END IF;

  IF batch.state <> 'prepared' OR batch.first_downloaded_at IS NOT NULL OR NEW.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'A report joins a batch that is prepared, before its file is downloaded' USING ERRCODE = 'RB016';
  END IF;
  IF paid.state <> 'exported' THEN
    RAISE EXCEPTION 'Only a report that was exported is paid' USING ERRCODE = 'RB016';
  END IF;
  IF (NEW.amount, batch.currency) IS DISTINCT FROM (paid.total, paid.currency) THEN
    RAISE EXCEPTION 'A report is paid for its total, in its currency' USING ERRCODE = 'RB016';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_payment_item BEFORE INSERT OR UPDATE ON app.payment_item
  FOR EACH ROW EXECUTE FUNCTION app.guard_payment_item();

-- RB016, at commit: a payment is the sum of its reports. Both tables are watched, because the check can be made to run
-- earlier (SET CONSTRAINTS) and a report be added afterwards. The amounts never change. The argument names the column
-- that holds the payment, and one that this cannot see is refused.
CREATE FUNCTION app.check_payment_sum() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  checked_id constant uuid := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
  IF NOT EXISTS (
    SELECT FROM app.payment AS p
    WHERE p.company_id = NEW.company_id AND p.id = checked_id AND p.amount = (
      SELECT coalesce(sum(i.amount), 0) FROM app.payment_item AS i
      WHERE i.company_id = NEW.company_id AND i.payment_id = checked_id
    )
  ) THEN
    RAISE EXCEPTION 'A payment is the sum of its reports' USING ERRCODE = 'RB016';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER check_payment_sum
  AFTER INSERT ON app.payment
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.check_payment_sum('id');
CREATE CONSTRAINT TRIGGER check_payment_sum
  AFTER INSERT ON app.payment_item
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.check_payment_sum('payment_id');

REVOKE EXECUTE
  ON FUNCTION app.guard_bank_account(), app.guard_payment_batch(), app.guard_payment(), app.guard_payment_item(),
    app.check_payment_sum()
  FROM PUBLIC;
GRANT EXECUTE
  ON FUNCTION app.guard_bank_account(), app.guard_payment_batch(), app.guard_payment(), app.guard_payment_item(),
    app.check_payment_sum()
  TO reimbear_app;
