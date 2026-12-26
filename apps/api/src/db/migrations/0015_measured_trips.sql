-- The addresses of trips and the ways between them, which a provider finds and measures with a key.

-- ---------------------------------------------------------------------------------------------------------------------
-- The key and what is asked with it
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE app.maps_settings (
  company_id uuid PRIMARY KEY,
  -- Null where the company has not given a key of its own.
  key_encrypted text,
  key_end text CHECK (char_length(key_end) = 4),
  state text NOT NULL DEFAULT 'off' CHECK (state IN ('off', 'untested', 'working', 'refused')),
  set_by uuid,
  set_at timestamptz,
  tested_at timestamptz,
  FOREIGN KEY (company_id, set_by) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT maps_settings_key_check CHECK (num_nonnulls(key_encrypted, key_end) IN (0, 2))
);

-- How many requests a company made on each day of its country. It names nobody, and nothing that was asked.
CREATE TABLE app.maps_use (
  company_id uuid NOT NULL,
  day date NOT NULL,
  requests integer NOT NULL CHECK (requests >= 1),
  PRIMARY KEY (company_id, day)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- The ways
-- ---------------------------------------------------------------------------------------------------------------------

-- A way as the provider measured it, between two places that it had found. It belongs to one person, whose home can be
-- one of them, and it never changes.
CREATE TABLE app.mileage_way (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  vehicle_kind text NOT NULL CHECK (vehicle_kind IN ('car', 'motorcycle', 'moped', 'bicycle')),
  from_place text NOT NULL CHECK (char_length(from_place) BETWEEN 1 AND 200),
  from_lat double precision NOT NULL CHECK (from_lat BETWEEN -90 AND 90),
  from_lon double precision NOT NULL CHECK (from_lon BETWEEN -180 AND 180),
  to_place text NOT NULL CHECK (char_length(to_place) BETWEEN 1 AND 200),
  to_lat double precision NOT NULL CHECK (to_lat BETWEEN -90 AND 90),
  to_lon double precision NOT NULL CHECK (to_lon BETWEEN -180 AND 180),
  -- Whole hundreds, as people type them.
  metres integer NOT NULL CHECK (metres > 0 AND metres % 100 = 0),
  minutes integer NOT NULL CHECK (minutes >= 0),
  has_ferry boolean NOT NULL,
  has_toll boolean NOT NULL,
  provider text NOT NULL,
  measured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, owner_id),
  FOREIGN KEY (company_id, owner_id) REFERENCES auth.membership (company_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX mileage_way_owner_idx ON app.mileage_way (company_id, owner_id, measured_at);

-- The way that the distance of a trip comes from, of the same person. `measured` is what was measured, as whoever
-- decides on the trip is told it. `measurable` says that the distance was typed although a service could have measured
-- it. No trip from before is.
ALTER TABLE app.mileage_trip
  ADD COLUMN way_id uuid,
  ADD COLUMN measured jsonb,
  ADD COLUMN measurable boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY (company_id, way_id, owner_id)
    REFERENCES app.mileage_way (company_id, id, owner_id) ON DELETE RESTRICT,
  ADD CONSTRAINT mileage_trip_measured_check CHECK (
    (way_id IS NULL) = (measured IS NULL) AND NOT (measurable AND way_id IS NOT NULL)
  );
CREATE INDEX mileage_trip_way_idx ON app.mileage_trip (company_id, way_id) WHERE way_id IS NOT NULL;

-- A trip that is deleted takes its way with it, unless another one has the same.
CREATE FUNCTION app.forget_way() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  DELETE FROM app.mileage_way AS w
  WHERE w.company_id = OLD.company_id AND w.id = OLD.way_id AND NOT EXISTS (
    SELECT FROM app.mileage_trip AS m WHERE m.company_id = OLD.company_id AND m.way_id = OLD.way_id
  );
  RETURN NULL;
EXCEPTION
  -- A trip that is made at this very moment took it.
  WHEN foreign_key_violation OR restrict_violation THEN RETURN NULL;
END
$$;
CREATE TRIGGER forget_way AFTER DELETE ON app.mileage_trip
  FOR EACH ROW WHEN (OLD.way_id IS NOT NULL) EXECUTE FUNCTION app.forget_way();

-- ---------------------------------------------------------------------------------------------------------------------
-- What is told of it
-- ---------------------------------------------------------------------------------------------------------------------

ALTER TABLE app.rule_finding
  DROP CONSTRAINT rule_finding_kind_check,
  ADD CONSTRAINT rule_finding_kind_check CHECK (kind IN (
    'limit', 'receipt-required', 'max-delay', 'duplicate',
    'charged-far-from-rate', 'rate-not-verified', 'vat-differs', 'unusual-rate', 'rates-unknown',
    'differs-from-reading', 'doubted-by-reading', 'invoice-needs-company-name', 'new-vehicle', 'vehicle-changed',
    'mileage-limit', 'rate-set-by-driver', 'typed-by-hand', 'mileage-year-set-right', 'distance-changed',
    'distance-not-measured'
  ));

ALTER TABLE app.setting_change
  DROP CONSTRAINT setting_change_area_check,
  ADD CONSTRAINT setting_change_area_check CHECK (area IN (
    'approval', 'retention', 'accounts', 'category', 'project', 'rule', 'vat-rate', 'mileage-rate', 'team',
    'manager', 'substitute', 'reading', 'bank-account', 'maps'
  ));

-- ---------------------------------------------------------------------------------------------------------------------
-- Rights and isolation
-- ---------------------------------------------------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON app.maps_settings TO reimbear_app;
GRANT SELECT, INSERT, UPDATE (requests) ON app.maps_use TO reimbear_app;
GRANT SELECT, INSERT, DELETE ON app.mileage_way TO reimbear_app;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['maps_settings', 'maps_use', 'mileage_way'] LOOP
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
-- The erasure
-- ---------------------------------------------------------------------------------------------------------------------

-- The functions and the view below are those of before, with the ways. A way goes with the places of the last trip that
-- has it.

CREATE POLICY erasure ON app.mileage_way FOR ALL TO CURRENT_USER
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION app.guard_expense_part() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- What goes after the legal period: the places of a trip, and the way between them.
  erased_columns constant text[] := ARRAY['from_place', 'to_place', 'way_id', 'measured'];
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

CREATE OR REPLACE FUNCTION app.without_texts(content jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$
  SELECT content || jsonb_build_object('title', '-', 'expenses', coalesce((
    SELECT jsonb_agg(
      x.expense || jsonb_build_object(
        'row', x.expense -> 'row' || '{
          "merchant": null, "merchantLatin": null, "note": null, "datePrinted": null, "attendees": [],
          "receiptId": null, "readingId": null
        }',
        'trip', CASE jsonb_typeof(x.expense -> 'trip')
          WHEN 'object' THEN x.expense -> 'trip' || '{
            "fromPlace": "-", "toPlace": "-", "wayId": null, "measured": null
          }'
        END,
        'reading', NULL,
        'findings', coalesce((
          SELECT jsonb_agg(f.finding - 'detail' || '{"explanation": null}' ORDER BY f.place)
          FROM jsonb_array_elements(x.expense -> 'findings') WITH ORDINALITY AS f (finding, place)
        ), '[]')
      ) ORDER BY x.place
    )
    FROM jsonb_array_elements(content -> 'expenses') WITH ORDINALITY AS x (expense, place)
  ), '[]'))
$$;

CREATE OR REPLACE FUNCTION app.erase_due(
  company uuid, most integer, OUT reports integer, OUT expenses integer, OUT receipts integer
)
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  report_ids uuid[];
  expense_ids uuid[];
  way_ids uuid[];
BEGIN
  -- A longer period that is being set is waited for, and then counts.
  PERFORM FROM app.accounting_settings AS a WHERE a.company_id = company FOR SHARE;

  -- What is due is asked again under the locks: a report can have been sent meanwhile.
  report_ids := ARRAY(
    SELECT t.id FROM app.retention AS t
    WHERE t.company_id = company AND t.kind = 'report' AND t.due ORDER BY t.id LIMIT most
  );
  PERFORM FROM app.report AS r WHERE r.company_id = company AND r.id = ANY (report_ids) ORDER BY r.id FOR NO KEY UPDATE;
  report_ids := ARRAY(
    SELECT t.id FROM app.retention AS t
    WHERE t.company_id = company AND t.kind = 'report' AND t.due AND t.id = ANY (report_ids)
  );
  expense_ids := ARRAY(
    SELECT t.id FROM app.retention AS t
    WHERE t.company_id = company AND t.kind = 'expense' AND t.due ORDER BY t.id LIMIT most
  );
  PERFORM FROM app.expense AS e
  WHERE e.company_id = company AND (e.report_id = ANY (report_ids) OR e.id = ANY (expense_ids))
  ORDER BY e.id FOR NO KEY UPDATE;
  expense_ids := ARRAY(
    SELECT e.id FROM app.expense AS e WHERE e.company_id = company AND e.report_id = ANY (report_ids)
    UNION ALL
    SELECT t.id FROM app.retention AS t
    WHERE t.company_id = company AND t.kind = 'expense' AND t.due AND t.id = ANY (expense_ids)
  );

  way_ids := ARRAY(
    SELECT m.way_id FROM app.mileage_trip AS m
    WHERE m.company_id = company AND m.expense_id = ANY (expense_ids) AND m.way_id IS NOT NULL
  );
  UPDATE app.mileage_trip AS m SET from_place = '-', to_place = '-', way_id = NULL, measured = NULL
  WHERE m.company_id = company AND m.expense_id = ANY (expense_ids);
  -- Another trip on the same way can have a later date.
  DELETE FROM app.mileage_way AS w
  WHERE w.company_id = company AND w.id = ANY (way_ids) AND NOT EXISTS (
    SELECT FROM app.mileage_trip AS m WHERE m.company_id = company AND m.way_id = w.id
  );
  UPDATE app.expense AS e
  SET merchant = NULL, merchant_latin = NULL, merchant_sha256 = NULL, note = NULL, date_printed = NULL,
    attendees = '{}', receipt_id = NULL, reading_id = NULL
  WHERE e.company_id = company AND e.id = ANY (expense_ids);
  UPDATE app.expense_change AS c SET before = '{}', after = '{}'
  WHERE c.company_id = company AND c.expense_id = ANY (expense_ids);
  -- An expense that went on to another report was judged in this one too.
  UPDATE app.rule_finding AS f SET detail = NULL, explanation = NULL
  WHERE f.company_id = company AND (f.report_id = ANY (report_ids) OR f.expense_id = ANY (expense_ids));

  UPDATE app.report_submission AS s SET content = app.without_texts(s.content)
  WHERE s.company_id = company AND s.report_id = ANY (report_ids);
  UPDATE app.approval AS a SET reason = CASE a.decision WHEN 'approved' THEN NULL ELSE '-' END
  WHERE a.company_id = company AND a.report_id = ANY (report_ids);
  UPDATE app.report_step AS s SET reason = NULL WHERE s.company_id = company AND s.report_id = ANY (report_ids);
  DELETE FROM app.report_comment AS c WHERE c.company_id = company AND c.report_id = ANY (report_ids);
  DELETE FROM app.notice AS n WHERE n.company_id = company AND n.report_id = ANY (report_ids);
  -- By the clock and not from the start of the transaction, which can have waited for the last step of a report.
  UPDATE app.report AS r SET title = '-', erased_at = clock_timestamp()
  WHERE r.company_id = company AND r.id = ANY (report_ids);

  reports := cardinality(report_ids);
  expenses := cardinality(expense_ids);
  -- Those that the expenses above held are among them, unless something that is kept holds them too.
  receipts := app.erase_receipts(company, ARRAY(
    SELECT t.id FROM app.retention AS t WHERE t.company_id = company AND t.kind = 'receipt' AND t.due
  ));

  UPDATE app.export AS x SET entries_encrypted = ''
  FROM app.retention AS t
  WHERE x.company_id = company AND t.company_id = company AND t.kind = 'export' AND t.due AND t.id = x.id;
  UPDATE app.payment_batch AS b SET file_encrypted = '', cancel_reason = NULL
  FROM app.retention AS t
  WHERE b.company_id = company AND t.company_id = company AND t.kind = 'batch' AND t.due AND t.id = b.id;
  -- What is no longer in use goes last: the files and the trips above may have been all that kept it.
  UPDATE app.bank_account AS b
  SET state = CASE b.state WHEN 'refused' THEN 'refused' ELSE 'replaced' END, details_encrypted = '', iban_end = '----'
  FROM app.retention AS t
  WHERE b.company_id = company AND t.company_id = company AND t.kind = 'account' AND t.due AND t.id = b.id;
  UPDATE app.vehicle AS v SET name = '-', registration = '-'
  FROM app.retention AS t
  WHERE v.company_id = company AND t.company_id = company AND t.kind = 'vehicle' AND t.due AND t.id = v.id;
END
$$;

CREATE OR REPLACE FUNCTION app.erase_leaver(
  company uuid, person uuid, OUT reports integer, OUT expenses integer, OUT receipts integer
)
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  report_ids uuid[];
BEGIN
  IF NOT EXISTS (
    SELECT FROM app.member AS m WHERE m.company_id = company AND m.user_id = person AND NOT m.active
  ) THEN
    RAISE EXCEPTION 'Only of someone who has left is everything erased at once' USING ERRCODE = 'RB018';
  END IF;

  -- All of them first, also those that were sent: an expense in one of them can be new.
  PERFORM FROM app.report AS r
  WHERE r.company_id = company AND r.owner_id = person AND r.state = 'draft' ORDER BY r.id FOR UPDATE;
  report_ids := ARRAY(
    SELECT r.id FROM app.report AS r
    WHERE r.company_id = company AND r.owner_id = person AND r.state = 'draft' AND NOT EXISTS (
      SELECT FROM app.report_submission AS s WHERE s.company_id = company AND s.report_id = r.id
    )
  );
  -- An expense that was sent in another report before is kept, outside of the draft.
  UPDATE app.expense AS e SET report_id = NULL
  WHERE e.company_id = company AND e.report_id = ANY (report_ids) AND e.locked_at IS NOT NULL;
  DELETE FROM app.expense AS e WHERE e.company_id = company AND e.owner_id = person AND e.locked_at IS NULL;
  GET DIAGNOSTICS expenses = ROW_COUNT;
  DELETE FROM app.report AS r WHERE r.company_id = company AND r.id = ANY (report_ids);
  GET DIAGNOSTICS reports = ROW_COUNT;

  UPDATE app.expense AS e SET receipt_id = NULL, reading_id = NULL
  FROM app.receipt AS k
  WHERE e.company_id = company AND e.owner_id = person AND k.company_id = company AND k.id = e.receipt_id
    AND k.locked_at IS NULL;
  receipts := app.erase_receipts(company, ARRAY(
    SELECT k.id FROM app.receipt AS k WHERE k.company_id = company AND k.owner_id = person AND k.locked_at IS NULL
  ));

  -- Those that only the trips above had are gone with them.
  DELETE FROM app.mileage_way AS w
  WHERE w.company_id = company AND w.owner_id = person AND NOT EXISTS (
    SELECT FROM app.mileage_trip AS m WHERE m.company_id = company AND m.way_id = w.id
  );
  DELETE FROM app.vehicle AS v
  WHERE v.company_id = company AND v.owner_id = person AND NOT EXISTS (
    SELECT FROM app.mileage_trip AS m WHERE m.company_id = company AND m.vehicle_id = v.id
  );
  DELETE FROM app.notice AS n WHERE n.company_id = company AND n.user_id = person;
  DELETE FROM app.notice_preference AS n WHERE n.company_id = company AND n.user_id = person;
  IF NOT app.has_open_report(company, person) THEN
    DELETE FROM app.person_settings AS p WHERE p.company_id = company AND p.user_id = person;
    DELETE FROM app.bank_account AS b
    WHERE b.company_id = company AND b.owner_id = person AND NOT EXISTS (
      SELECT FROM app.payment AS p WHERE p.company_id = company AND p.account_id = b.id
    );
  END IF;
END
$$;

CREATE OR REPLACE VIEW app.leaver WITH (security_invoker = true) AS
  SELECT * FROM (
    SELECT
      m.company_id,
      m.user_id,
      m.name,
      (
        SELECT count(*) FROM app.report AS r
        WHERE r.company_id = m.company_id AND r.owner_id = m.user_id AND r.state = 'draft' AND NOT EXISTS (
          SELECT FROM app.report_submission AS s WHERE s.company_id = r.company_id AND s.report_id = r.id
        )
      )::integer AS reports,
      (
        SELECT count(*) FROM app.expense AS e
        WHERE e.company_id = m.company_id AND e.owner_id = m.user_id AND e.locked_at IS NULL
      )::integer AS expenses,
      (
        SELECT count(*) FROM app.receipt AS k
        WHERE k.company_id = m.company_id AND k.owner_id = m.user_id AND k.locked_at IS NULL
      )::integer AS receipts,
      EXISTS (SELECT FROM app.notice AS n WHERE n.company_id = m.company_id AND n.user_id = m.user_id)
        OR EXISTS (SELECT FROM app.notice_preference AS n WHERE n.company_id = m.company_id AND n.user_id = m.user_id)
        OR EXISTS (
          SELECT FROM app.vehicle AS v
          WHERE v.company_id = m.company_id AND v.owner_id = m.user_id AND NOT EXISTS (
            SELECT FROM app.mileage_trip AS t WHERE t.company_id = v.company_id AND t.vehicle_id = v.id
          )
        )
        OR EXISTS (
          SELECT FROM app.mileage_way AS w
          WHERE w.company_id = m.company_id AND w.owner_id = m.user_id AND NOT EXISTS (
            SELECT FROM app.mileage_trip AS t WHERE t.company_id = w.company_id AND t.way_id = w.id
          )
        )
        OR (NOT app.has_open_report(m.company_id, m.user_id) AND (
          EXISTS (SELECT FROM app.person_settings AS p WHERE p.company_id = m.company_id AND p.user_id = m.user_id)
          OR EXISTS (
            SELECT FROM app.bank_account AS b
            WHERE b.company_id = m.company_id AND b.owner_id = m.user_id AND NOT EXISTS (
              SELECT FROM app.payment AS p WHERE p.company_id = b.company_id AND p.account_id = b.id
            )
          )
        )) AS others
    FROM app.member AS m
    WHERE NOT m.active
  ) AS l
  WHERE l.reports + l.expenses + l.receipts > 0 OR l.others;
