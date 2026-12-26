-- Expenses, from the receipt to the reviewed report, for the role reimbear_app.
--
-- PostgreSQL checks foreign keys without row-level security, so a reference to an id alone could name a row of another
-- company. Every reference below therefore holds the company, and also the owner where both rows must be of one person.
-- A person is a membership, which is never deleted: the history keeps its names.
--
-- A unique key is checked without row-level security too, and its refusal would tell that another company has the row.
-- Every unique key therefore starts with the company, the primary keys included: an id is unique within its company.
--
-- Amounts are whole numbers in the smallest unit of their currency.

-- ---------------------------------------------------------------------------------------------------------------------
-- The people of a company
-- ---------------------------------------------------------------------------------------------------------------------

-- A view reads with the rights of its owner, to whom the forced row-level security of auth.membership shows nothing
-- without a policy.
CREATE POLICY directory ON auth.membership
  FOR SELECT TO CURRENT_USER
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

-- The only way business code sees people: those of the company of the transaction, and no password or other secret. It
-- names the company itself, because an owner that is a superuser is subject to no policy.
CREATE VIEW app.member WITH (security_barrier = true) AS
  SELECT m.company_id, m.user_id, m.id AS member_id, u.name, u.email, u.locale, m.roles, m.removed_at IS NULL AS active
  FROM auth.membership AS m
  JOIN auth."user" AS u ON u.id = m.user_id
  WHERE m.company_id = nullif(current_setting('app.company_id', true), '')::uuid;

-- People who share a manager, so that a new person needs no setting of their own.
CREATE TABLE app.team (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  -- Who approves for the people of the team who have no manager of their own.
  manager_id uuid,
  -- Whoever joins the company without a team named enters this one.
  newcomers boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, manager_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT team_newcomers_check CHECK (NOT newcomers OR archived_at IS NULL)
);
CREATE UNIQUE INDEX team_name_key ON app.team (company_id, lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX team_newcomers_key ON app.team (company_id) WHERE newcomers;

CREATE TABLE app.person_settings (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  team_id uuid,
  -- Chosen for this person, in place of the manager of their team.
  manager_id uuid,
  substitute_id uuid,
  substitute_from date,
  substitute_until date,
  -- When the person saw to whom the images of their receipts are sent.
  reading_seen_at timestamptz,
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, team_id) REFERENCES app.team (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, manager_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, substitute_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT person_settings_someone_else_check CHECK (manager_id <> user_id AND substitute_id <> user_id),
  CONSTRAINT person_settings_substitute_check CHECK (
    num_nonnulls(substitute_id, substitute_from, substitute_until) IN (0, 3) AND substitute_from <= substitute_until
  )
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.accounting_settings (
  company_id uuid PRIMARY KEY,
  vat_registered boolean NOT NULL DEFAULT true,
  -- Null until the company confirms a period.
  retention_years smallint CHECK (retention_years BETWEEN 1 AND 30),
  second_approval_above bigint CHECK (second_approval_above >= 0),
  second_approver_id uuid,
  employees_account text,
  employees_account_name text,
  journal text,
  journal_name text,
  export_format jsonb,
  siren text CHECK (siren ~ '^[0-9]{9}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, second_approver_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);

-- The rates of the company's own, beside those of its country. A rate is in hundredths of a percent.
CREATE TABLE app.vat_rate (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  rate integer NOT NULL CHECK (rate BETWEEN 0 AND 3000),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  from_day date NOT NULL,
  until_day date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, rate, from_day),
  CHECK (from_day <= until_day)
);

-- Each change of a setting with its values. The activity log holds the same change by its id and its SHA-256.
CREATE TABLE app.setting_change (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  area text NOT NULL CHECK (area IN (
    'approval', 'retention', 'accounts', 'category', 'project', 'rule', 'vat-rate', 'mileage-rate', 'team',
    'manager', 'substitute', 'reading', 'bank-account'
  )),
  -- What was changed, if the area has several. It may be gone since.
  target_id uuid,
  before jsonb,
  after jsonb,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, actor_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE app.category (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  -- The kind of expense that a reading gives and that this category stands for. The list is EXPENSE_KINDS of
  -- @reimbear/reading. A test compares them.
  kind text CHECK (kind IN (
    'meal', 'hotel', 'train', 'flight', 'taxi', 'public-transport', 'fuel', 'parking', 'toll', 'car-rental', 'office',
    'phone', 'software', 'training', 'entertainment', 'gift', 'fee', 'other'
  )),
  account text,
  account_name text,
  vat_account text,
  vat_account_name text,
  vat_recovery_percent smallint NOT NULL DEFAULT 100 CHECK (vat_recovery_percent BETWEEN 0 AND 100),
  needs_attendees boolean NOT NULL DEFAULT false,
  position integer NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX category_name_key ON app.category (company_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE app.project (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  code text CHECK (char_length(code) <= 30),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX project_name_key ON app.project (company_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE app.expense_rule (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('limit', 'receipt-required', 'max-delay', 'duplicate')),
  category_id uuid,
  amount bigint CHECK (amount >= 0),
  days integer CHECK (days BETWEEN 1 AND 366),
  level text NOT NULL CHECK (level IN ('warn', 'block')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE NULLS NOT DISTINCT (company_id, kind, category_id),
  FOREIGN KEY (company_id, category_id) REFERENCES app.category (company_id, id) ON DELETE RESTRICT,
  CONSTRAINT expense_rule_values_check CHECK (
    (category_id IS NOT NULL) = (kind = 'limit')
    AND (amount IS NOT NULL) = (kind IN ('limit', 'receipt-required'))
    AND (days IS NOT NULL) = (kind = 'max-delay')
  )
);

-- The last number given in each series. The row stays locked until the transaction ends, so a number that is not used
-- after all is given again.
CREATE TABLE app.counter (
  company_id uuid NOT NULL,
  name text NOT NULL CHECK (name IN ('report', 'entry', 'export', 'batch')),
  value bigint NOT NULL CHECK (value >= 0),
  PRIMARY KEY (company_id, name)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Receipts
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.receipt (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  original_name text NOT NULL CHECK (char_length(original_name) <= 255),
  media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  byte_size integer NOT NULL CHECK (byte_size > 0),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  object_key text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  preview_state text NOT NULL DEFAULT 'pending' CHECK (preview_state IN ('pending', 'ready', 'failed')),
  preview_error text,
  page_count integer CHECK (page_count >= 1),
  -- The first submission of a report that holds it. It is kept from then on.
  locked_at timestamptz,
  retain_until date,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  UNIQUE (company_id, object_key),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX receipt_sha256_idx ON app.receipt (company_id, sha256);

CREATE TABLE app.receipt_page (
  company_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  page integer NOT NULL CHECK (page >= 1),
  object_key text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  byte_size integer NOT NULL CHECK (byte_size > 0),
  PRIMARY KEY (company_id, receipt_id, page),
  UNIQUE (company_id, object_key),
  FOREIGN KEY (company_id, receipt_id) REFERENCES app.receipt (company_id, id) ON DELETE CASCADE
);

-- The files to delete from the store, once their row is gone.
CREATE TABLE app.file_removal (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  object_key text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('deleted', 'replaced', 'orphan')),
  remove_after timestamptz NOT NULL,
  PRIMARY KEY (company_id, id)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.report (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  number bigint NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  state text NOT NULL DEFAULT 'draft' CHECK (
    state IN ('draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed')
  ),
  -- Raised each time the report goes back to draft.
  round integer NOT NULL DEFAULT 1 CHECK (round >= 1),
  -- The approval it waits for, or the last one it had.
  level smallint NOT NULL DEFAULT 1 CHECK (level IN (1, 2)),
  needs_second boolean NOT NULL DEFAULT false,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total bigint,
  submitted_at timestamptz,
  approved_at timestamptz,
  reviewed_at timestamptz,
  exported_at timestamptz,
  reimbursed_at timestamptz,
  -- The report that this one takes back.
  reverses_id uuid,
  -- What was asked, for a reversal.
  body_sha256 bytea CHECK (octet_length(body_sha256) = 32),
  -- When its texts and receipts went, after the legal period.
  erased_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  UNIQUE (company_id, number),
  UNIQUE (company_id, reverses_id),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reverses_id, owner_id) REFERENCES app.report (company_id, id, owner_id) ON DELETE RESTRICT
);
CREATE INDEX report_state_idx ON app.report (company_id, state, submitted_at);
CREATE INDEX report_owner_idx ON app.report (company_id, owner_id, created_at);

-- The expenses as they were sent in each round: what was approved, whatever happens later.
CREATE TABLE app.report_submission (
  company_id uuid NOT NULL,
  report_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  total bigint NOT NULL,
  content jsonb NOT NULL,
  -- That of the canonical JSON of the content.
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, report_id, round),
  FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE RESTRICT
);

CREATE TABLE app.approval (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  report_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  level smallint NOT NULL CHECK (level IN (1, 2)),
  actor_id uuid NOT NULL,
  -- The absent person whom the actor replaced.
  acting_for_id uuid,
  decision text NOT NULL CHECK (decision IN ('approved', 'refused', 'correction')),
  reason text CHECK (char_length(reason) BETWEEN 1 AND 1000),
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, report_id, round, level),
  FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, actor_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, acting_for_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT approval_reason_required_check CHECK (decision = 'approved' OR reason IS NOT NULL)
);

-- The way of the report, as the screen shows it.
CREATE TABLE app.report_step (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  report_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  action text NOT NULL CHECK (action IN (
    'create', 'submit', 'withdraw', 'approve', 'refuse', 'ask-correction', 'correct', 'return', 'review', 'export',
    'reimburse', 'reverse'
  )),
  from_state text CHECK (from_state IN ('draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed')),
  to_state text NOT NULL CHECK (to_state IN ('draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed')),
  actor_id uuid,
  reason text CHECK (char_length(reason) BETWEEN 1 AND 1000),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, actor_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX report_step_report_idx ON app.report_step (company_id, report_id);

CREATE TABLE app.report_comment (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  report_id uuid NOT NULL,
  -- The expense that the comment is about. It can leave the report, or be deleted before it was ever submitted.
  expense_id uuid,
  author_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, author_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX report_comment_report_idx ON app.report_comment (company_id, report_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------------------------------------------------

-- A check cannot look into an array by itself.
CREATE FUNCTION app.texts_fit(texts text[], longest integer) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$
  SELECT NOT EXISTS (SELECT FROM unnest(texts) AS t WHERE t IS NULL OR char_length(t) NOT BETWEEN 1 AND longest)
$$;

-- An expense has no state of its own: it follows its report. Any part of a draft can be missing.
CREATE TABLE app.expense (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  report_id uuid,
  kind text NOT NULL CHECK (kind IN ('purchase', 'mileage', 'reversal')),
  spent_on date,
  date_printed text CHECK (char_length(date_printed) <= 60),
  -- As printed, and in Latin letters if it is printed in others.
  merchant text CHECK (char_length(merchant) <= 200),
  merchant_latin text CHECK (char_length(merchant_latin) <= 200),
  -- The SHA-256 of the name of the shop, or of the way of a trip, as the application compares it.
  merchant_sha256 bytea CHECK (octet_length(merchant_sha256) = 32),
  note text CHECK (char_length(note) <= 500),
  category_id uuid,
  project_id uuid,
  -- Any country and any currency of the world.
  country text CHECK (country ~ '^[A-Z]{2}$'),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  amount bigint CHECK (amount BETWEEN -10000000000000 AND 10000000000000),
  -- The decimals of the currency when the amount was entered: an old amount is still written as it was.
  currency_digits smallint CHECK (currency_digits BETWEEN 0 AND 4),
  -- Part of the amount.
  tip bigint CHECK (tip >= 0),
  company_amount bigint CHECK (company_amount BETWEEN -10000000000000 AND 10000000000000),
  rate text CHECK (rate ~ '^[0-9]+(\.[0-9]+)?$'),
  rate_source text CHECK (rate_source IN ('same', 'ecb', 'ec-monthly', 'card', 'typed')),
  rate_day date,
  receipt_id uuid,
  -- What finds a duplicate, written by the database: the SHA-256 of the receipt, and that of the person, the day, the
  -- amount, the currency and the merchant.
  receipt_sha256 bytea,
  purchase_sha256 bytea,
  -- What was read on the receipt, fixed at submission.
  reading_id uuid,
  -- The doubtful fields that the person confirmed.
  confirmed_fields text[] NOT NULL DEFAULT '{}',
  attendees text[] NOT NULL DEFAULT '{}' CHECK (cardinality(attendees) <= 50 AND app.texts_fit(attendees, 100)),
  -- The expense that this one takes back.
  reverses_id uuid,
  -- The first submission. The expense is never deleted from then on: its owner withdraws it.
  locked_at timestamptz,
  withdrawn_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  UNIQUE (company_id, reverses_id),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, report_id, owner_id) REFERENCES app.report (company_id, id, owner_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, category_id) REFERENCES app.category (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, project_id) REFERENCES app.project (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, receipt_id, owner_id) REFERENCES app.receipt (company_id, id, owner_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reverses_id, owner_id) REFERENCES app.expense (company_id, id, owner_id) ON DELETE RESTRICT,
  -- A trip sets the year of its vehicle right, which was paid too much when a trip on a better part of the scale was
  -- taken back.
  CONSTRAINT expense_positive_check CHECK (kind <> 'purchase' OR (amount > 0 AND company_amount > 0)),
  -- So a reversal, whose amount is negative, has no tip of its own.
  CONSTRAINT expense_tip_within_amount_check CHECK (tip <= amount),
  CONSTRAINT expense_reversal_check CHECK ((kind = 'reversal') = (reverses_id IS NOT NULL)),
  CONSTRAINT expense_amount_currency_check CHECK (
    amount IS NULL OR (currency IS NOT NULL AND currency_digits IS NOT NULL)
  ),
  -- Whoever writes a merchant and forgets it would hide the duplicates of the expense.
  CONSTRAINT expense_merchant_compared_check CHECK (
    kind = 'reversal' OR merchant IS NULL OR merchant_sha256 IS NOT NULL
  )
);
CREATE INDEX expense_owner_idx ON app.expense (company_id, owner_id, created_at, id);
CREATE INDEX expense_report_idx ON app.expense (company_id, report_id);
CREATE INDEX expense_receipt_idx ON app.expense (company_id, receipt_id);
-- What finds the duplicates of an expense, by the file and by the purchase, from the oldest. However many are the same,
-- the first few are read and no other. No condition compares the owner by itself: expense_owner_idx has the same order,
-- and would be read from end to end for a person whose expenses look alike to the planner and are not.
CREATE INDEX expense_same_file_sent_idx ON app.expense (company_id, receipt_sha256, created_at, id)
  WHERE locked_at IS NOT NULL AND withdrawn_at IS NULL AND kind <> 'reversal';
CREATE INDEX expense_same_file_unsent_idx
  ON app.expense (company_id, receipt_sha256, (CASE WHEN locked_at IS NULL THEN owner_id END), created_at, id)
  WHERE withdrawn_at IS NULL AND kind <> 'reversal';
CREATE INDEX expense_same_purchase_sent_idx ON app.expense (company_id, purchase_sha256, created_at, id)
  WHERE locked_at IS NOT NULL AND withdrawn_at IS NULL AND kind <> 'reversal';
CREATE INDEX expense_same_purchase_unsent_idx ON app.expense (company_id, purchase_sha256, created_at, id)
  WHERE locked_at IS NULL AND withdrawn_at IS NULL AND kind <> 'reversal';

CREATE FUNCTION app.set_expense_sha256() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  NEW.receipt_sha256 := (
    SELECT k.sha256 FROM app.receipt AS k WHERE k.company_id = NEW.company_id AND k.id = NEW.receipt_id
  );
  -- Null as long as one of them is missing. Each has one length, so no two purchases give the same bytes.
  NEW.purchase_sha256 := sha256(
    uuid_send(NEW.owner_id) || date_send(NEW.spent_on) || int8send(NEW.amount) || NEW.currency::bytea
      || NEW.merchant_sha256
  );
  RETURN NEW;
END
$$;
CREATE TRIGGER set_expense_sha256 BEFORE INSERT OR UPDATE ON app.expense
  FOR EACH ROW EXECUTE FUNCTION app.set_expense_sha256();

CREATE TABLE app.expense_line (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 1),
  vat_rate integer NOT NULL CHECK (vat_rate BETWEEN 0 AND 3000),
  -- In the currency of the expense.
  gross bigint NOT NULL,
  vat bigint NOT NULL,
  -- Null where the category decides.
  account text,
  vat_account text,
  recovery_percent smallint CHECK (recovery_percent BETWEEN 0 AND 100),
  -- Fixed at review, in the currency of the company.
  booked_gross bigint,
  booked_vat bigint,
  booked_recoverable bigint,
  booked_percent smallint CHECK (booked_percent BETWEEN 0 AND 100),
  booked_account text,
  booked_account_name text,
  booked_vat_account text,
  booked_vat_account_name text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, expense_id, position),
  FOREIGN KEY (company_id, expense_id) REFERENCES app.expense (company_id, id) ON DELETE CASCADE,
  CONSTRAINT expense_line_vat_check CHECK (abs(vat) <= abs(gross) AND (vat = 0 OR sign(vat) = sign(gross)))
);

-- The taxes of a purchase in another country, as printed.
CREATE TABLE app.expense_tax (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 10),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  rate integer CHECK (rate >= 0),
  amount bigint NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, expense_id, position),
  FOREIGN KEY (company_id, expense_id) REFERENCES app.expense (company_id, id) ON DELETE CASCADE
);

-- The rules that an expense did not follow and what was odd about it, fixed at each submission.
CREATE TABLE app.rule_finding (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  kind text NOT NULL CHECK (kind IN (
    'limit', 'receipt-required', 'max-delay', 'duplicate',
    'charged-far-from-rate', 'rate-not-verified', 'vat-differs', 'unusual-rate', 'rates-unknown',
    'differs-from-reading', 'doubted-by-reading', 'invoice-needs-company-name', 'new-vehicle', 'vehicle-changed',
    'mileage-limit', 'rate-set-by-driver', 'typed-by-hand', 'mileage-year-set-right'
  )),
  level text NOT NULL CHECK (level IN ('warn', 'block')),
  -- The rule as it was, for a finding that comes from one.
  rule jsonb,
  -- What a flag is about: for a field that a person changed, what was read and what was sent.
  detail jsonb,
  -- The other expense of a duplicate, which may be deleted since.
  other_expense_id uuid,
  explanation text CHECK (char_length(explanation) <= 500),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, expense_id) REFERENCES app.expense (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX rule_finding_expense_idx ON app.rule_finding (company_id, expense_id);

-- What the accountant corrected.
CREATE TABLE app.expense_change (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  -- The report that held the expense then. The rounds of another one have the same numbers.
  report_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  before jsonb NOT NULL,
  after jsonb NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, expense_id) REFERENCES app.expense (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, actor_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX expense_change_expense_idx ON app.expense_change (company_id, expense_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- Mileage
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.vehicle (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  registration text NOT NULL CHECK (char_length(registration) BETWEEN 1 AND 20),
  kind text NOT NULL CHECK (kind IN ('car', 'motorcycle', 'moped', 'bicycle')),
  -- The line of the country's scale that the vehicle is on, such as its fiscal power.
  option_id text,
  electric boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE app.mileage_trip (
  company_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  from_place text NOT NULL CHECK (char_length(from_place) BETWEEN 1 AND 200),
  to_place text NOT NULL CHECK (char_length(to_place) BETWEEN 1 AND 200),
  metres integer NOT NULL CHECK (metres > 0),
  year smallint NOT NULL,
  -- What the person had already driven that year with the vehicle, fixed at submission.
  metres_before bigint CHECK (metres_before >= 0),
  rule jsonb,
  rule_source text NOT NULL CHECK (rule_source IN ('country', 'company')),
  rule_from date NOT NULL,
  PRIMARY KEY (company_id, expense_id),
  FOREIGN KEY (company_id, expense_id, owner_id) REFERENCES app.expense (company_id, id, owner_id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, vehicle_id, owner_id) REFERENCES app.vehicle (company_id, id, owner_id) ON DELETE RESTRICT
);
CREATE INDEX mileage_trip_vehicle_idx ON app.mileage_trip (company_id, vehicle_id, year);

-- The rates of the company's own, which win over those of its country.
CREATE TABLE app.mileage_rate (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  vehicle_kind text NOT NULL CHECK (vehicle_kind IN ('car', 'motorcycle', 'moped', 'bicycle')),
  from_day date NOT NULL,
  per_km text NOT NULL CHECK (per_km ~ '^[0-9]+(\.[0-9]+)?$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, vehicle_kind, from_day)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Notices
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.notice (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  -- The report that the notice is about, which may be deleted since.
  report_id uuid,
  -- Ids only.
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX notice_person_idx ON app.notice (company_id, user_id, created_at);
-- Every page counts them, and most notices were read long ago.
CREATE INDEX notice_unread_idx ON app.notice (company_id, user_id) WHERE read_at IS NULL;

CREATE TABLE app.notice_preference (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  email boolean NOT NULL,
  PRIMARY KEY (company_id, user_id, kind),
  FOREIGN KEY (company_id, user_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Exchange rates
-- ---------------------------------------------------------------------------------------------------------------------

-- What is published for everyone belongs to no company, and is kept out of the schema where every table has one.
CREATE SCHEMA ref;
REVOKE ALL ON SCHEMA ref FROM PUBLIC;
GRANT USAGE ON SCHEMA ref TO reimbear_app;

CREATE TABLE ref.exchange_rate (
  source text NOT NULL CHECK (source IN ('ecb', 'ec-monthly')),
  -- The first of the month for a monthly rate.
  day date NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  per_euro numeric(20, 10) NOT NULL CHECK (per_euro > 0),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, day, currency),
  CONSTRAINT exchange_rate_month_check CHECK (source <> 'ec-monthly' OR extract(day FROM day) = 1)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------------------------------------------------

-- The identity role reads it too, to ask in the same way as the business role whether a person still has a right.
GRANT SELECT ON app.member TO reimbear_app, reimbear_auth;
-- What is written once: the history, and what others rely on.
GRANT SELECT, INSERT
  ON app.setting_change, app.report_submission, app.approval, app.report_step, app.report_comment, app.rule_finding,
     app.expense_change, ref.exchange_rate
  TO reimbear_app;
-- What is archived or changed, and never deleted.
GRANT SELECT, INSERT, UPDATE
  ON app.team, app.person_settings, app.accounting_settings, app.category, app.project, app.counter, app.vehicle
  TO reimbear_app;
GRANT SELECT, INSERT, DELETE ON app.receipt, app.receipt_page, app.file_removal TO reimbear_app;
GRANT UPDATE (preview_state, preview_error, page_count, locked_at, retain_until) ON app.receipt TO reimbear_app;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON app.vat_rate, app.expense_rule, app.report, app.expense, app.expense_line, app.expense_tax, app.mileage_trip,
     app.mileage_rate, app.notice, app.notice_preference
  TO reimbear_app;
-- Whoever joins a company enters a team in the same transaction, which is one of the identity role. The invitation says
-- before that which team it is, and who approves for it.
GRANT SELECT (company_id, id, name, manager_id, newcomers, archived_at) ON app.team TO reimbear_auth;
GRANT SELECT (company_id, user_id), INSERT (company_id, user_id, team_id),
  UPDATE (team_id, manager_id, substitute_id, substitute_from, substitute_until)
  ON app.person_settings TO reimbear_auth;

-- ---------------------------------------------------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------------------------------------------------

-- The pattern of the first migration, for each table above.
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'team', 'person_settings', 'accounting_settings', 'vat_rate', 'setting_change', 'category', 'project',
    'expense_rule', 'counter', 'receipt', 'receipt_page', 'file_removal', 'report', 'report_submission', 'approval',
    'report_step', 'report_comment', 'expense', 'expense_line', 'expense_tax', 'rule_finding', 'expense_change',
    'vehicle', 'mileage_trip', 'mileage_rate', 'notice', 'notice_preference'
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

CREATE POLICY identity_company ON app.team
  FOR SELECT TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
-- Someone who comes back starts without the manager and the substitute that they had. The identity role takes them away,
-- and cannot choose any: a row that it writes has neither.
CREATE POLICY identity_company ON app.person_settings
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (
    company_id = nullif(current_setting('app.company_id', true), '')::uuid
    AND manager_id IS NULL AND substitute_id IS NULL
  );

-- ---------------------------------------------------------------------------------------------------------------------
-- What the database refuses by itself
-- ---------------------------------------------------------------------------------------------------------------------

-- These functions run as the role that makes the change. Each query in them sees what was committed before it started,
-- so a query that waits for a lock, or comes after one that did, reads what the other transaction left. Each names the
-- company, because two companies can have the same id.
--
-- A reference is checked after the trigger, and finds what was committed in between. A row that names one the trigger
-- cannot see is therefore refused at once, as by the reference (23503): it would be accepted without being judged.

-- Whether app.erase makes this change: it alone runs as the owner of the tables, besides the cascades of a deletion. The
-- functions below let it take away what is erased after the legal period, and nothing else.
CREATE FUNCTION app.is_erasing(table_id oid) RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = ''
AS $$
  SELECT current_user = pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class AS c WHERE c.oid = table_id
$$;

-- RB010: nobody approves their own report, for themself or through a substitute, and nobody approves it twice. An
-- approval is only for what lies submitted now, else it would count for content that its author never saw.
CREATE FUNCTION app.guard_approval() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  judged record;
BEGIN
  -- Two approvals of one report wait for each other, so that the second sees the first.
  SELECT r.owner_id, r.state, r.round, r.level INTO judged
  FROM app.report AS r
  WHERE r.company_id = NEW.company_id AND r.id = NEW.report_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The report of this approval does not exist' USING ERRCODE = '23503';
  END IF;
  IF judged.owner_id IN (NEW.actor_id, NEW.acting_for_id) THEN
    RAISE EXCEPTION 'The owner of a report cannot decide on it' USING ERRCODE = 'RB010';
  END IF;
  IF (judged.state, judged.round, judged.level) IS DISTINCT FROM ('submitted', NEW.round, NEW.level) THEN
    RAISE EXCEPTION 'The report does not wait for this approval' USING ERRCODE = 'RB010';
  END IF;
  IF EXISTS (
    SELECT FROM app.approval AS a
    WHERE a.company_id = NEW.company_id AND a.report_id = NEW.report_id AND a.round = NEW.round
      AND a.level <> NEW.level AND a.actor_id = NEW.actor_id AND a.decision = 'approved'
  ) THEN
    RAISE EXCEPTION 'This person already approved the report at the other level' USING ERRCODE = 'RB010';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_approval BEFORE INSERT ON app.approval
  FOR EACH ROW EXECUTE FUNCTION app.guard_approval();

-- RB011: an expense and what belongs to it change only as far as their report allows. The lock on the report makes an
-- edit and a change of state wait for each other: whichever comes second sees the first.
CREATE FUNCTION app.guard_expense() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- What the accountant may still change in an approved report.
  open_columns constant text[] := ARRAY['category_id', 'project_id', 'version', 'updated_at'];
  -- What goes after the legal period.
  erased_columns constant text[] := ARRAY[
    'merchant', 'merchant_latin', 'merchant_sha256', 'note', 'date_printed', 'attendees', 'receipt_id', 'reading_id'
  ];
  judged record;
  joined boolean := false;
BEGIN
  -- An expense that moves is judged on the report it leaves and on the one it joins.
  FOR judged IN
    SELECT r.id, r.state, r.reverses_id, r.created_at
    FROM app.report AS r
    WHERE r.company_id = coalesce(NEW.company_id, OLD.company_id) AND r.id IN (OLD.report_id, NEW.report_id)
    ORDER BY r.id
    FOR SHARE
  LOOP
    joined := joined OR judged.id IS NOT DISTINCT FROM NEW.report_id;
    CONTINUE WHEN judged.state = 'draft';
    CONTINUE WHEN judged.state = 'approved' AND TG_OP = 'UPDATE'
      AND to_jsonb(NEW) - open_columns = to_jsonb(OLD) - open_columns;
    CONTINUE WHEN TG_OP = 'UPDATE' AND app.is_erasing(TG_RELID)
      AND to_jsonb(NEW) - erased_columns = to_jsonb(OLD) - erased_columns;
    -- A reversal is written whole, in the transaction that creates it.
    CONTINUE WHEN judged.state = 'reviewed' AND TG_OP = 'INSERT'
      AND judged.reverses_id IS NOT NULL AND judged.created_at = now();
    RAISE EXCEPTION 'The report of this expense no longer allows this change' USING ERRCODE = 'RB011';
  END LOOP;

  IF NEW.report_id IS NOT NULL AND NOT joined THEN
    RAISE EXCEPTION 'The report of this expense does not exist' USING ERRCODE = '23503';
  END IF;

  IF OLD.locked_at IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.locked_at IS NULL) THEN
    RAISE EXCEPTION 'An expense that was submitted is kept' USING ERRCODE = 'RB011';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER guard_expense BEFORE INSERT OR UPDATE OR DELETE ON app.expense
  FOR EACH ROW EXECUTE FUNCTION app.guard_expense();

-- RB011 for the rows of an expense. The argument names the state of the report, beside draft, in which they change.
CREATE FUNCTION app.guard_expense_part() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- What goes after the legal period: the places of a trip.
  erased_columns constant text[] := ARRAY['from_place', 'to_place'];
  expense_ids uuid[];
  report_ids uuid[];
  judged record;
BEGIN
  -- The lock keeps the expense in its report until this change is committed. When the expense itself is being deleted,
  -- and its rows with it, nothing is found: that deletion was judged already.
  SELECT array_agg(e.id), array_agg(e.report_id) INTO expense_ids, report_ids
  FROM (
    SELECT x.id, x.report_id
    FROM app.expense AS x
    WHERE x.company_id = coalesce(NEW.company_id, OLD.company_id) AND x.id IN (OLD.expense_id, NEW.expense_id)
    ORDER BY x.id
    FOR SHARE
  ) AS e;
  IF TG_OP <> 'DELETE' AND NEW.expense_id <> ALL (coalesce(expense_ids, '{}')) THEN
    RAISE EXCEPTION 'The expense of this row does not exist' USING ERRCODE = '23503';
  END IF;

  FOR judged IN
    SELECT r.state, r.reverses_id, r.created_at
    FROM app.report AS r
    WHERE r.company_id = coalesce(NEW.company_id, OLD.company_id) AND r.id = ANY (report_ids)
    ORDER BY r.id
    FOR SHARE
  LOOP
    CONTINUE WHEN judged.state IN ('draft', TG_ARGV[0]);
    CONTINUE WHEN TG_OP = 'UPDATE' AND app.is_erasing(TG_RELID)
      AND to_jsonb(NEW) - erased_columns = to_jsonb(OLD) - erased_columns;
    CONTINUE WHEN judged.state = 'reviewed' AND TG_OP = 'INSERT'
      AND judged.reverses_id IS NOT NULL AND judged.created_at = now();
    RAISE EXCEPTION 'The report of this expense no longer allows this change' USING ERRCODE = 'RB011';
  END LOOP;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER guard_expense_part BEFORE INSERT OR UPDATE OR DELETE ON app.expense_line
  FOR EACH ROW EXECUTE FUNCTION app.guard_expense_part('approved');
CREATE TRIGGER guard_expense_part BEFORE INSERT OR UPDATE OR DELETE ON app.expense_tax
  FOR EACH ROW EXECUTE FUNCTION app.guard_expense_part('draft');
CREATE TRIGGER guard_expense_part BEFORE INSERT OR UPDATE OR DELETE ON app.mileage_trip
  FOR EACH ROW EXECUTE FUNCTION app.guard_expense_part('draft');

-- RB015 for a report that may not be reversed, and RB012 for one that does not start where a report starts.
CREATE FUNCTION app.guard_new_report() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  original record;
BEGIN
  IF NEW.state <> (CASE WHEN NEW.reverses_id IS NULL THEN 'draft' ELSE 'reviewed' END) THEN
    RAISE EXCEPTION 'A report starts as a draft, and a reversal as reviewed' USING ERRCODE = 'RB012';
  END IF;
  IF NEW.reverses_id IS NOT NULL THEN
    SELECT r.state, r.reverses_id INTO original
    FROM app.report AS r
    WHERE r.company_id = NEW.company_id AND r.id = NEW.reverses_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The report to reverse does not exist' USING ERRCODE = '23503';
    END IF;
    IF original.reverses_id IS NOT NULL OR original.state NOT IN ('reviewed', 'exported', 'reimbursed') THEN
      RAISE EXCEPTION 'Only a reviewed report that is not itself a reversal can be reversed' USING ERRCODE = 'RB015';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_new_report BEFORE INSERT ON app.report
  FOR EACH ROW EXECUTE FUNCTION app.guard_new_report();

-- RB012 and RB014: what a report needs to change its state, and what no longer moves once it was submitted.
CREATE FUNCTION app.guard_report() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  -- The time of creation says when the rows of a reversal may be written, so it does not move either.
  IF (NEW.owner_id, NEW.reverses_id, NEW.created_at) IS DISTINCT FROM (OLD.owner_id, OLD.reverses_id, OLD.created_at)
    OR (
      OLD.state <> 'draft'
      AND (NEW.total, NEW.currency, NEW.needs_second) IS DISTINCT FROM (OLD.total, OLD.currency, OLD.needs_second)
    )
  THEN
    RAISE EXCEPTION 'What was submitted no longer changes' USING ERRCODE = 'RB014';
  END IF;

  -- The pairs are STATE_PAIRS of @reimbear/core. A test compares them.
  IF NEW.state <> OLD.state AND (OLD.state, NEW.state) NOT IN (
    ('draft', 'submitted'), ('submitted', 'draft'), ('submitted', 'approved'), ('approved', 'draft'),
    ('approved', 'reviewed'), ('reviewed', 'exported'), ('exported', 'reimbursed')
  ) THEN
    RAISE EXCEPTION 'A report cannot go from % to %', OLD.state, NEW.state USING ERRCODE = 'RB012';
  END IF;

  -- A round has one submission and its own approvals. Without a new one, they would count for what is sent next.
  IF NEW.round <> OLD.round + (NEW.state = 'draft' AND OLD.state <> 'draft')::integer THEN
    RAISE EXCEPTION 'A report starts a new round exactly when it goes back to draft' USING ERRCODE = 'RB012';
  END IF;

  IF NEW.state = 'submitted' AND OLD.state <> 'submitted' AND NOT EXISTS (
    SELECT FROM app.report_submission AS s
    WHERE s.company_id = NEW.company_id AND s.report_id = NEW.id AND s.round = NEW.round
  ) THEN
    RAISE EXCEPTION 'What is submitted must be kept' USING ERRCODE = 'RB012';
  END IF;

  -- An expense without the time of its submission could still be deleted later. One that joins at this moment holds a
  -- lock on the report, which this change waited for, so it is seen here.
  IF NEW.state = 'submitted' AND OLD.state <> 'submitted' AND EXISTS (
    SELECT FROM app.expense AS e
    WHERE e.company_id = NEW.company_id AND e.report_id = NEW.id AND e.locked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'An expense that is submitted must be locked' USING ERRCODE = 'RB012';
  END IF;

  IF (NEW.state, NEW.level) IS DISTINCT FROM (OLD.state, OLD.level)
    AND (NEW.state = 'approved' OR (NEW.state = 'submitted' AND NEW.level = 2))
    AND (
      SELECT count(*) FROM app.approval AS a
      WHERE a.company_id = NEW.company_id AND a.report_id = NEW.id AND a.round = NEW.round
        AND a.decision = 'approved' AND (a.level = 1 OR (NEW.state = 'approved' AND NEW.needs_second))
    ) < (CASE WHEN NEW.state = 'approved' AND NEW.needs_second THEN 2 ELSE 1 END)
  THEN
    RAISE EXCEPTION 'An approval is missing' USING ERRCODE = 'RB012';
  END IF;

  IF NEW.state = 'reviewed' AND OLD.state <> 'reviewed' AND EXISTS (
    SELECT FROM app.expense AS e
    CROSS JOIN LATERAL (
      SELECT
        sum(l.gross) AS gross,
        sum(l.booked_gross) AS booked_gross,
        bool_or(
          num_nulls(l.booked_gross, l.booked_vat, l.booked_recoverable) > 0
          OR coalesce(l.booked_account, '') = ''
          OR (l.booked_recoverable <> 0 AND coalesce(l.booked_vat_account, '') = '')
        ) AS incomplete
      FROM app.expense_line AS l
      WHERE l.company_id = e.company_id AND l.expense_id = e.id
    ) AS lines
    WHERE e.company_id = NEW.company_id AND e.report_id = NEW.id
      -- An amount that is missing, or an expense without a line, is not equal either.
      AND (e.amount = lines.gross AND e.company_amount = lines.booked_gross AND NOT lines.incomplete) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'The booked lines of an expense are incomplete or do not add up' USING ERRCODE = 'RB012';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_report BEFORE UPDATE ON app.report
  FOR EACH ROW EXECUTE FUNCTION app.guard_report();

-- RB014 for a reversal, which is reviewed from the start and has no submission: without an expense, no reference would
-- keep it. Any other report that left the draft is kept by its submission.
CREATE FUNCTION app.guard_reversal_deletion() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'A reversal is kept' USING ERRCODE = 'RB014';
END
$$;
CREATE TRIGGER guard_reversal_deletion BEFORE DELETE ON app.report
  FOR EACH ROW WHEN (OLD.reverses_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_reversal_deletion();

-- RB015 for the rows of a reversal: each is the exact negative of its own row in the original, and no other report
-- holds one. They are judged as they are written, because a check at commit can be made to run earlier (SET
-- CONSTRAINTS), before the last of them.
CREATE FUNCTION app.guard_reversal_expense() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- Null for an ordinary report, and for an expense in no report.
  original_id constant uuid := (
    SELECT r.reverses_id FROM app.report AS r WHERE r.company_id = NEW.company_id AND r.id = NEW.report_id
  );
BEGIN
  -- Outside a reversal, such a row would escape the check on positive amounts, and stand in the way of the real one.
  IF (NEW.kind = 'reversal' OR original_id IS NOT NULL) AND NOT EXISTS (
    SELECT FROM app.expense AS o
    WHERE o.company_id = NEW.company_id AND o.id = NEW.reverses_id AND o.report_id = original_id
      AND (NEW.currency, NEW.currency_digits, NEW.amount, NEW.company_amount)
        IS NOT DISTINCT FROM (o.currency, o.currency_digits, -o.amount, -o.company_amount)
  ) THEN
    RAISE EXCEPTION 'A reversal must be the exact negative of its original' USING ERRCODE = 'RB015';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER guard_reversal_expense AFTER INSERT OR UPDATE OF kind, report_id, reverses_id ON app.expense
  FOR EACH ROW WHEN (NEW.kind = 'reversal' OR NEW.report_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_reversal_expense();

CREATE FUNCTION app.guard_reversal_line() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT FROM app.expense AS e
    JOIN app.report AS r ON r.company_id = e.company_id AND r.id = e.report_id
    WHERE e.company_id = NEW.company_id AND e.id = NEW.expense_id AND r.reverses_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM app.expense_line AS o
      WHERE o.company_id = e.company_id AND o.expense_id = e.reverses_id AND o.position = NEW.position
        AND (
          NEW.vat_rate, NEW.gross, NEW.vat, NEW.booked_gross, NEW.booked_vat, NEW.booked_recoverable,
          NEW.booked_percent, NEW.booked_account, NEW.booked_account_name, NEW.booked_vat_account,
          NEW.booked_vat_account_name
        ) IS NOT DISTINCT FROM (
          o.vat_rate, -o.gross, -o.vat, -o.booked_gross, -o.booked_vat, -o.booked_recoverable,
          o.booked_percent, o.booked_account, o.booked_account_name, o.booked_vat_account,
          o.booked_vat_account_name
        )
    )
  ) THEN
    RAISE EXCEPTION 'A reversal must be the exact negative of its original' USING ERRCODE = 'RB015';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER guard_reversal_line AFTER INSERT ON app.expense_line
  FOR EACH ROW EXECUTE FUNCTION app.guard_reversal_line();

-- RB015, at commit: a reversal brings every amount of the original to zero. Its rows were judged one by one, no two of
-- them reverse the same one, and none is changed or deleted (RB011). So it is whole when it has as many as the original.
CREATE FUNCTION app.check_reversal() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  original app.report;
BEGIN
  SELECT r.* INTO original FROM app.report AS r WHERE r.company_id = NEW.company_id AND r.id = NEW.reverses_id;

  IF original.reverses_id IS NOT NULL
    OR (original.state IN ('reviewed', 'exported', 'reimbursed')) IS NOT TRUE
    OR (NEW.currency, NEW.total) IS DISTINCT FROM (original.currency, -original.total)
    OR EXISTS (
      SELECT FROM (
        SELECT count(DISTINCT e.id) AS expenses, count(l.id) AS lines
        FROM app.expense AS e
        LEFT JOIN app.expense_line AS l ON l.company_id = e.company_id AND l.expense_id = e.id
        WHERE e.company_id = NEW.company_id AND e.report_id IN (NEW.id, original.id)
        GROUP BY e.report_id
      ) AS held
      -- A single row: only one of the two reports holds anything.
      HAVING count(*) = 1 OR min(held.expenses) <> max(held.expenses) OR min(held.lines) <> max(held.lines)
    )
  THEN
    RAISE EXCEPTION 'A reversal must be the exact negative of its original' USING ERRCODE = 'RB015';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER check_reversal
  AFTER INSERT ON app.report
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.reverses_id IS NOT NULL)
  EXECUTE FUNCTION app.check_reversal();

-- RB013: a receipt that was submitted is kept, and for at least as long as was once decided. Only app.erase removes it,
-- after its date.
CREATE FUNCTION app.guard_receipt() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND app.is_erasing(TG_RELID) AND NOT EXISTS (
    SELECT FROM app.retention_rule AS t WHERE t.company_id = OLD.company_id AND OLD.retain_until >= t.today
  ) THEN
    RETURN OLD;
  END IF;
  IF OLD.locked_at IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.locked_at IS NULL) THEN
    RAISE EXCEPTION 'A receipt that was submitted is kept' USING ERRCODE = 'RB013';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.retain_until IS NOT NULL AND (NEW.retain_until >= OLD.retain_until) IS NOT TRUE THEN
    RAISE EXCEPTION 'A receipt cannot be kept for less time' USING ERRCODE = 'RB013';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER guard_receipt BEFORE UPDATE OR DELETE ON app.receipt
  FOR EACH ROW EXECUTE FUNCTION app.guard_receipt();

REVOKE EXECUTE
  ON FUNCTION app.texts_fit(text[], integer), app.guard_approval(), app.guard_expense(), app.guard_expense_part(),
    app.guard_new_report(), app.guard_report(), app.guard_reversal_deletion(), app.guard_reversal_expense(),
    app.guard_reversal_line(), app.check_reversal(), app.guard_receipt(), app.is_erasing(oid),
    app.set_expense_sha256()
  FROM PUBLIC;
GRANT EXECUTE
  ON FUNCTION app.texts_fit(text[], integer), app.guard_approval(), app.guard_expense(), app.guard_expense_part(),
    app.guard_new_report(), app.guard_report(), app.guard_reversal_deletion(), app.guard_reversal_expense(),
    app.guard_reversal_line(), app.check_reversal(), app.guard_receipt(), app.is_erasing(oid),
    app.set_expense_sha256()
  TO reimbear_app;
