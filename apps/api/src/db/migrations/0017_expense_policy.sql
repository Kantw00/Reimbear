-- The expense policy of a company, and what an expense says of itself for it.

-- ---------------------------------------------------------------------------------------------------------------------
-- The policy
-- ---------------------------------------------------------------------------------------------------------------------

-- What exists once. A company without a row has no policy yet, and neither has one whose row is not set. A level that is
-- null is that of a rule that is off, and what the rule says is kept for the day when it is on again.
CREATE TABLE app.policy (
  company_id uuid PRIMARY KEY,
  -- False until somebody saves the policy. Such a row only counts the changes of the rules in app.expense_rule, which
  -- the first sheet shows too: without it, saving that sheet would undo them unseen.
  is_set boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- The last change of anything that people read in it, the amounts of places and teams included.
  changed_at timestamptz NOT NULL DEFAULT now(),
  -- Their amounts are in the table below.
  meals_level text CHECK (meals_level IN ('inform', 'warn', 'block')),
  guests_level text CHECK (guests_level IN ('inform', 'warn', 'block')),
  hotels_level text CHECK (hotels_level IN ('inform', 'warn', 'block')),
  -- What is only read informs. A ticket that is entered is bought already, so it is never blocked for its day.
  hotel_booking_level text CHECK (hotel_booking_level = 'inform'),
  hotel_booking_days integer CHECK (hotel_booking_days BETWEEN 1 AND 366),
  short_flight_level text CHECK (short_flight_level IN ('inform', 'warn')),
  short_flight_days integer CHECK (short_flight_days BETWEEN 1 AND 366),
  short_flight_class text CHECK (short_flight_class IN ('economy', 'premium-economy', 'business', 'first')),
  long_flight_level text CHECK (long_flight_level IN ('inform', 'warn')),
  long_flight_days integer CHECK (long_flight_days BETWEEN 1 AND 366),
  long_flight_class text CHECK (long_flight_class IN ('economy', 'premium-economy', 'business', 'first')),
  -- No two places on the earth are further from each other.
  long_flight_from_km integer NOT NULL DEFAULT 3500 CHECK (long_flight_from_km BETWEEN 1 AND 20100),
  train_level text CHECK (train_level = 'inform'),
  train_class text CHECK (train_class IN ('second', 'first')),
  -- Where the company is: a flight is measured from there. The number is that of the list of cities.
  city text CHECK (char_length(city) BETWEEN 1 AND 100),
  city_country text CHECK (city_country ~ '^[A-Z]{2}$'),
  city_id integer CHECK (city_id > 0),
  never_paid text[] NOT NULL DEFAULT '{}' CHECK (cardinality(never_paid) <= 50 AND app.texts_fit(never_paid, 200)),
  words text CHECK (char_length(words) BETWEEN 1 AND 5000),
  -- A receipt, the delay and the duplicates are in app.expense_rule as long as they warn or block. That table knows no
  -- other level: the rule is here when it informs or is off, and then not there.
  receipt_level text CHECK (receipt_level = 'inform'),
  receipt_above bigint CHECK (receipt_above BETWEEN 0 AND 10000000000000),
  delay_level text CHECK (delay_level = 'inform'),
  delay_days integer CHECK (delay_days BETWEEN 1 AND 366),
  duplicate_level text CHECK (duplicate_level = 'inform'),
  CONSTRAINT policy_values_check CHECK (
    (hotel_booking_level IS NULL OR hotel_booking_days IS NOT NULL)
    AND (short_flight_level IS NULL OR short_flight_days IS NOT NULL)
    AND (long_flight_level IS NULL OR long_flight_days IS NOT NULL)
    AND (train_level IS NULL OR train_class IS NOT NULL)
    AND (receipt_level IS NULL OR receipt_above IS NOT NULL)
    AND (delay_level IS NULL OR delay_days IS NOT NULL)
    AND (city IS NULL) = (city_country IS NULL)
    AND (city_id IS NULL OR city IS NOT NULL)
  )
);

-- An amount, in the currency of the company. With a team, it takes the place of the same one for everybody, for the
-- people of that team. A team can also have a class of its own for a flight.
CREATE TABLE app.policy_amount (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  subject text NOT NULL CHECK (subject IN (
    'breakfast', 'lunch', 'dinner', 'day', 'guests', 'night', 'limit', 'short-flight', 'long-flight'
  )),
  team_id uuid,
  -- Without a city, for the whole country. Without a country, for everywhere.
  country text CHECK (country ~ '^[A-Z]{2}$'),
  city text CHECK (char_length(city) BETWEEN 1 AND 100),
  -- The name as the application compares it, for a city that was typed.
  city_key text CHECK (char_length(city_key) BETWEEN 1 AND 400),
  -- That of the list of cities, by which the city is the same one in every language.
  city_id integer CHECK (city_id > 0),
  category_id uuid,
  unit text CHECK (unit IN ('expense', 'person', 'day', 'month', 'year')),
  level text CHECK (level IN ('inform', 'warn', 'block')),
  amount bigint CHECK (amount BETWEEN 0 AND 10000000000000),
  travel_class text CHECK (travel_class IN ('economy', 'premium-economy', 'business', 'first')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  CONSTRAINT policy_amount_key UNIQUE NULLS NOT DISTINCT
    (company_id, team_id, subject, category_id, unit, country, city_key, city_id),
  FOREIGN KEY (company_id, team_id) REFERENCES app.team (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, category_id) REFERENCES app.category (company_id, id) ON DELETE RESTRICT,
  CONSTRAINT policy_amount_values_check CHECK (
    (category_id IS NOT NULL) = (subject = 'limit')
    AND (unit IS NOT NULL) = (subject = 'limit')
    AND (travel_class IS NOT NULL) = (subject IN ('short-flight', 'long-flight'))
    AND (amount IS NULL) = (subject IN ('short-flight', 'long-flight'))
    AND (team_id IS NOT NULL OR subject NOT IN ('short-flight', 'long-flight'))
    AND (country IS NULL OR subject NOT IN ('limit', 'short-flight', 'long-flight'))
    AND (city IS NULL OR country IS NOT NULL)
    AND (city IS NULL) = (city_key IS NULL)
    AND (city_id IS NULL OR city IS NOT NULL)
  ),
  -- A limit has a level of its own, and that of a team is the same. A limit for one expense that warns or blocks is in
  -- app.expense_rule.
  CONSTRAINT policy_amount_own_level_check CHECK (
    level IS NULL OR (subject = 'limit' AND team_id IS NULL AND (unit <> 'expense' OR level = 'inform'))
  )
);
-- One city is there once, whatever it is called.
CREATE UNIQUE INDEX policy_amount_city_key ON app.policy_amount (company_id, team_id, subject, city_id)
  NULLS NOT DISTINCT WHERE city_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON app.policy TO reimbear_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.policy_amount TO reimbear_app;

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['policy', 'policy_amount'] LOOP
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
-- The facts of an expense
-- ---------------------------------------------------------------------------------------------------------------------

-- Null: nobody said it. The numbers of the cities are those of the list of cities.
ALTER TABLE app.expense
  ADD COLUMN meal text CHECK (meal IN ('breakfast', 'lunch', 'dinner')),
  -- At the table, the employee included.
  ADD COLUMN people smallint CHECK (people BETWEEN 1 AND 500),
  ADD COLUMN nights smallint CHECK (nights BETWEEN 1 AND 366),
  ADD COLUMN city text CHECK (char_length(city) BETWEEN 1 AND 100),
  ADD COLUMN city_id integer CHECK (city_id > 0),
  ADD COLUMN travels_by text CHECK (travels_by IN ('flight', 'train')),
  ADD COLUMN from_city text CHECK (char_length(from_city) BETWEEN 1 AND 100),
  ADD COLUMN from_city_id integer CHECK (from_city_id > 0),
  ADD COLUMN to_city text CHECK (char_length(to_city) BETWEEN 1 AND 100),
  ADD COLUMN to_city_id integer CHECK (to_city_id > 0),
  -- As somebody said it, also when it is the day of the expense.
  ADD COLUMN booked_on date,
  ADD COLUMN departs_on date,
  -- In a straight line between the two cities, as the application calculated it.
  ADD COLUMN distance_km integer CHECK (distance_km BETWEEN 0 AND 20100),
  -- What the rules that warn or block said when the expense was last sent, also of what was within a limit or could not
  -- be checked. It names no city. Null where no rule applied.
  ADD COLUMN policy_answers jsonb CHECK (jsonb_typeof(policy_answers) = 'object'),
  ADD CONSTRAINT expense_facts_check CHECK (
    kind <> 'mileage' OR num_nonnulls(
      meal, people, nights, city, city_id, travels_by, from_city, from_city_id, to_city, to_city_id, booked_on,
      departs_on, distance_km
    ) = 0
  ),
  -- A number without the name would outlive it.
  ADD CONSTRAINT expense_cities_check CHECK (
    (city_id IS NULL OR city IS NOT NULL)
    AND (from_city_id IS NULL OR from_city IS NOT NULL)
    AND (to_city_id IS NULL OR to_city IS NOT NULL)
  );

-- What a person spent in a day, a month or a year, in one category or in all.
CREATE INDEX expense_spent_idx ON app.expense (company_id, owner_id, spent_on, category_id)
  WHERE withdrawn_at IS NULL AND kind <> 'reversal';

-- ---------------------------------------------------------------------------------------------------------------------
-- What is told of it
-- ---------------------------------------------------------------------------------------------------------------------

-- `rule` holds the rule as it was, without a city. What was compared is in `detail`, which the erasure empties.
ALTER TABLE app.rule_finding
  DROP CONSTRAINT rule_finding_kind_check,
  ADD CONSTRAINT rule_finding_kind_check CHECK (kind IN (
    'limit', 'receipt-required', 'max-delay', 'duplicate',
    'charged-far-from-rate', 'rate-not-verified', 'vat-differs', 'unusual-rate', 'rates-unknown',
    'differs-from-reading', 'doubted-by-reading', 'invoice-needs-company-name', 'new-vehicle', 'vehicle-changed',
    'mileage-limit', 'rate-set-by-driver', 'typed-by-hand', 'mileage-year-set-right', 'distance-changed',
    'distance-not-measured', 'policy-amount', 'policy-booking'
  ));

-- ---------------------------------------------------------------------------------------------------------------------
-- The erasure
-- ---------------------------------------------------------------------------------------------------------------------

-- The view and the functions below are those of before, with the cities of an expense and what the policy said of it.

CREATE OR REPLACE VIEW app.retention WITH (security_invoker = true) AS
  SELECT kept.company_id, kept.kind, kept.id, d.until, d.until < t.today AS due
  FROM (
    -- A report that was sent, or a reversal, which never is. One that is moved after it was erased may have texts
    -- again. A report that came back is a draft in which its owner goes on: it waits for the last change of each
    -- expense that it holds, and has no date at all while one of them was never sent.
    SELECT
      r.company_id,
      'report' AS kind,
      r.id,
      (
        SELECT max(k.retain_until)
        FROM app.expense AS e
        JOIN app.receipt AS k ON k.company_id = e.company_id AND k.id = e.receipt_id
        WHERE e.company_id = r.company_id AND e.report_id = r.id
      ) AS receipt_until,
      greatest(r.reviewed_at, (
        SELECT max(s.at) FROM app.report_submission AS s WHERE s.company_id = r.company_id AND s.report_id = r.id
      ), (
        SELECT max(greatest(e.locked_at, e.updated_at))
        FROM app.expense AS e
        WHERE e.company_id = r.company_id AND e.report_id = r.id
      )) AS since
    FROM app.report AS r
    WHERE (
      r.reverses_id IS NOT NULL
      OR EXISTS (SELECT FROM app.report_submission AS s WHERE s.company_id = r.company_id AND s.report_id = r.id)
    ) AND (
      r.erased_at IS NULL
      OR EXISTS (
        SELECT FROM app.report_step AS s
        WHERE s.company_id = r.company_id AND s.report_id = r.id AND s.at > r.erased_at
      )
    ) AND NOT EXISTS (
      SELECT FROM app.expense AS e
      WHERE e.company_id = r.company_id AND e.report_id = r.id AND e.locked_at IS NULL
    )
    UNION ALL
    -- An expense that was sent and is in no report any more, withdrawn or not, while it has a text or a receipt.
    SELECT
      e.company_id,
      'expense',
      e.id,
      (SELECT k.retain_until FROM app.receipt AS k WHERE k.company_id = e.company_id AND k.id = e.receipt_id),
      -- When it was locked is its first submission. It was changed when it left its last report.
      greatest(e.locked_at, e.updated_at)
    FROM app.expense AS e
    WHERE e.report_id IS NULL AND e.locked_at IS NOT NULL AND (
      num_nonnulls(
        e.merchant, e.merchant_latin, e.note, e.date_printed, e.receipt_id, e.city, e.from_city, e.to_city,
        e.policy_answers
      ) > 0
      OR e.attendees <> '{}'
      OR EXISTS (
        SELECT FROM app.mileage_trip AS m
        WHERE m.company_id = e.company_id AND m.expense_id = e.id AND (m.from_place, m.to_place) <> ('-', '-')
      )
    )
    UNION ALL
    -- A receipt that was sent and that no expense holds any more.
    SELECT k.company_id, 'receipt', k.id, k.retain_until, k.locked_at
    FROM app.receipt AS k
    WHERE k.locked_at IS NOT NULL AND NOT EXISTS (
      SELECT FROM app.expense AS e WHERE e.company_id = k.company_id AND e.receipt_id = k.id
    )
    UNION ALL
    -- The entries of an export name people and merchants. They go once every report in it was erased.
    SELECT x.company_id, 'export', x.id, NULL, x.created_at
    FROM app.export AS x
    WHERE octet_length(x.entries_encrypted) > 0 AND NOT EXISTS (
      SELECT FROM app.export_item AS i
      JOIN app.expense AS e ON e.company_id = i.company_id AND e.id = i.expense_id
      JOIN app.report AS r ON r.company_id = e.company_id AND r.id = e.report_id
      WHERE i.company_id = x.company_id AND i.export_id = x.id AND r.erased_at IS NULL
    )
    UNION ALL
    -- So does the file of a payment, which holds bank accounts, with the reason of one that was cancelled.
    SELECT b.company_id, 'batch', b.id, NULL, greatest(b.created_at, b.closed_at)
    FROM app.payment_batch AS b
    WHERE octet_length(b.file_encrypted) > 0 AND NOT EXISTS (
      SELECT FROM app.payment AS p
      JOIN app.payment_item AS i ON i.company_id = p.company_id AND i.payment_id = p.id
      JOIN app.report AS r ON r.company_id = i.company_id AND r.id = i.report_id
      WHERE p.company_id = b.company_id AND p.batch_id = b.id AND r.erased_at IS NULL
    )
    UNION ALL
    -- The account of a person that is no longer in use, paid to or not, once no file that paid to it is left. It was
    -- decided on before the first payment, so its own date has passed when theirs has.
    SELECT b.company_id, 'account', b.id, NULL, greatest(b.created_at, b.decided_at)
    FROM app.bank_account AS b
    WHERE b.owner_id IS NOT NULL AND b.details_encrypted <> ''
      AND (b.state IN ('replaced', 'refused') OR (
        EXISTS (
          SELECT FROM app.member AS m WHERE m.company_id = b.company_id AND m.user_id = b.owner_id AND NOT m.active
        )
        AND NOT app.has_open_report(b.company_id, b.owner_id)
      ))
      AND NOT EXISTS (
        SELECT FROM app.payment AS p
        JOIN app.payment_batch AS f ON f.company_id = p.company_id AND f.id = p.batch_id
        WHERE p.company_id = b.company_id AND p.account_id = b.id AND octet_length(f.file_encrypted) > 0
      )
    UNION ALL
    -- The same for a vehicle, once the places of all its trips are gone.
    SELECT v.company_id, 'vehicle', v.id, NULL, v.created_at
    FROM app.vehicle AS v
    WHERE (v.name, v.registration) <> ('-', '-')
      AND (v.archived_at IS NOT NULL OR EXISTS (
        SELECT FROM app.member AS m WHERE m.company_id = v.company_id AND m.user_id = v.owner_id AND NOT m.active
      ))
      AND NOT EXISTS (
        SELECT FROM app.mileage_trip AS m
        WHERE m.company_id = v.company_id AND m.vehicle_id = v.id AND (m.from_place, m.to_place) <> ('-', '-')
      )
  ) AS kept
  JOIN app.retention_rule AS t ON t.company_id = kept.company_id
  CROSS JOIN LATERAL (
    SELECT greatest(
      kept.receipt_until,
      make_date(extract(year FROM kept.since AT TIME ZONE t.time_zone)::integer + t.years, 12, 31)
    ) AS until
  ) AS d;

CREATE OR REPLACE FUNCTION app.guard_expense() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- What the accountant may still change in an approved report.
  open_columns constant text[] := ARRAY['category_id', 'project_id', 'version', 'updated_at'];
  -- What goes after the legal period.
  erased_columns constant text[] := ARRAY[
    'merchant', 'merchant_latin', 'merchant_sha256', 'note', 'date_printed', 'attendees', 'receipt_id', 'reading_id',
    'city', 'city_id', 'from_city', 'from_city_id', 'to_city', 'to_city_id', 'policy_answers'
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

CREATE OR REPLACE FUNCTION app.without_texts(content jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE
  SET search_path = ''
AS $$
  SELECT content || jsonb_build_object('title', '-', 'expenses', coalesce((
    SELECT jsonb_agg(
      x.expense || jsonb_build_object(
        'row', x.expense -> 'row' || '{
          "merchant": null, "merchantLatin": null, "note": null, "datePrinted": null, "attendees": [],
          "receiptId": null, "readingId": null, "city": null, "cityId": null, "fromCity": null, "fromCityId": null,
          "toCity": null, "toCityId": null, "policyAnswers": null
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
    attendees = '{}', receipt_id = NULL, reading_id = NULL, city = NULL, city_id = NULL, from_city = NULL,
    from_city_id = NULL, to_city = NULL, to_city_id = NULL, policy_answers = NULL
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
