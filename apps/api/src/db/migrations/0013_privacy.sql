-- What is erased: receipts and texts once the legal period has passed, and what someone who has left never submitted.
--
-- The role reimbear_app cannot do it by itself: it asks app.erase, which decides alone what may go.

-- ---------------------------------------------------------------------------------------------------------------------
-- How long
-- ---------------------------------------------------------------------------------------------------------------------

-- The period of each company, and the day it is there. The years are the longer of those that the company chose and
-- those of its country, which are the answers of `retentionYears` of @reimbear/countries. The time zones are TIME_ZONES
-- of @reimbear/core. A test compares them.
CREATE VIEW app.retention_rule WITH (security_invoker = true) AS
  SELECT
    s.company_id,
    greatest(a.retention_years, c.years) AS years,
    c.time_zone,
    (now() AT TIME ZONE c.time_zone)::date AS today
  FROM app.company_settings AS s
  JOIN (VALUES
    ('AT', 7, 'Europe/Vienna'), ('BE', 7, 'Europe/Brussels'), ('BG', 10, 'Europe/Sofia'),
    ('CH', 10, 'Europe/Zurich'), ('CY', 6, 'Asia/Nicosia'), ('CZ', 10, 'Europe/Prague'),
    ('DE', 8, 'Europe/Berlin'), ('DK', 5, 'Europe/Copenhagen'), ('EE', 7, 'Europe/Tallinn'),
    ('ES', 6, 'Europe/Madrid'), ('FI', 6, 'Europe/Helsinki'), ('FR', 10, 'Europe/Paris'),
    ('GR', 10, 'Europe/Athens'), ('HR', 11, 'Europe/Zagreb'), ('HU', 8, 'Europe/Budapest'),
    ('IE', 6, 'Europe/Dublin'), ('IT', 10, 'Europe/Rome'), ('LT', 10, 'Europe/Vilnius'),
    ('LU', 10, 'Europe/Luxembourg'), ('LV', 5, 'Europe/Riga'), ('MT', 10, 'Europe/Malta'),
    ('NL', 7, 'Europe/Amsterdam'), ('PL', 5, 'Europe/Warsaw'), ('PT', 10, 'Europe/Lisbon'),
    ('RO', 5, 'Europe/Bucharest'), ('SE', 7, 'Europe/Stockholm'), ('SI', 10, 'Europe/Ljubljana'),
    ('SK', 10, 'Europe/Bratislava')
  ) AS c (country, years, time_zone) ON c.country = s.country
  LEFT JOIN app.accounting_settings AS a ON a.company_id = s.company_id;

-- Whether a person has a report that is not at its end: who approves it and where it is paid are still needed.
CREATE FUNCTION app.has_open_report(company uuid, person uuid) RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT FROM app.report AS r
    WHERE r.company_id = company AND r.owner_id = person AND r.erased_at IS NULL
      AND r.state IN ('submitted', 'approved', 'reviewed', 'exported')
  )
$$;

-- What is kept for the accounts and not erased yet, and until which day. The period is counted from the end of the
-- year, as when a receipt is submitted or reviewed, and the date of a receipt counts when it is later.
CREATE VIEW app.retention WITH (security_invoker = true) AS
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
      num_nonnulls(e.merchant, e.merchant_latin, e.note, e.date_printed, e.receipt_id) > 0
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

-- ---------------------------------------------------------------------------------------------------------------------
-- Those who have left
-- ---------------------------------------------------------------------------------------------------------------------

-- Whoever has left and has something that nobody has to keep: exactly what app.erase_leaver takes away.
CREATE VIEW app.leaver WITH (security_invoker = true) AS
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

-- ---------------------------------------------------------------------------------------------------------------------
-- The erasure
-- ---------------------------------------------------------------------------------------------------------------------

-- app.erase runs as the owner of the tables, to whom their forced row-level security shows nothing without a policy.
-- This one gives the company of the transaction and no other, on the tables that the erasure reads or writes.
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'company_settings', 'accounting_settings', 'person_settings', 'receipt', 'receipt_page', 'file_removal', 'report',
    'report_submission', 'approval', 'report_step', 'report_comment', 'expense', 'rule_finding', 'expense_change',
    'vehicle', 'mileage_trip', 'notice', 'notice_preference', 'bank_account', 'export', 'export_item',
    'payment_batch', 'payment', 'payment_item'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY erasure ON app.%I FOR ALL TO CURRENT_USER
         USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)
         WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)',
      name
    );
  END LOOP;
END
$$;

-- What a submission keeps once its texts are gone, in the same shape: whoever decided on it may still open it. The
-- amounts stay, and so does the SHA-256 of each receipt.
CREATE FUNCTION app.without_texts(content jsonb) RETURNS jsonb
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
          WHEN 'object' THEN x.expense -> 'trip' || '{"fromPlace": "-", "toPlace": "-"}'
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

-- Deletes receipts that no expense holds, and returns how many. Their files leave the store seven days later, so that
-- no backup of the database is ahead of its files.
CREATE FUNCTION app.erase_receipts(company uuid, receipt_ids uuid[]) RETURNS integer
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  erased integer;
BEGIN
  -- An expense that takes one of them at this moment waits, and is then refused.
  PERFORM FROM app.receipt AS k WHERE k.company_id = company AND k.id = ANY (receipt_ids) ORDER BY k.id FOR UPDATE;
  receipt_ids := ARRAY(
    SELECT k.id FROM app.receipt AS k
    WHERE k.company_id = company AND k.id = ANY (receipt_ids) AND NOT EXISTS (
      SELECT FROM app.expense AS e WHERE e.company_id = company AND e.receipt_id = k.id
    )
  );
  INSERT INTO app.file_removal (company_id, object_key, byte_size, reason, remove_after)
  SELECT company, f.object_key, f.byte_size, 'deleted', now() + interval '7 days'
  FROM (
    SELECT k.object_key, k.byte_size FROM app.receipt AS k WHERE k.company_id = company AND k.id = ANY (receipt_ids)
    UNION ALL
    SELECT p.object_key, p.byte_size FROM app.receipt_page AS p
    WHERE p.company_id = company AND p.receipt_id = ANY (receipt_ids)
  ) AS f;
  -- Its pages and its readings go with it.
  DELETE FROM app.receipt AS k WHERE k.company_id = company AND k.id = ANY (receipt_ids);
  GET DIAGNOSTICS erased = ROW_COUNT;
  RETURN erased;
END
$$;

-- Takes the receipts and the texts from what is due, at most `most` reports and as many expenses outside a report. The
-- amounts, the accounts, the numbers, the days, who decided and every SHA-256 stay. A text that cannot be empty becomes
-- a hyphen.
CREATE FUNCTION app.erase_due(
  company uuid, most integer, OUT reports integer, OUT expenses integer, OUT receipts integer
)
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  report_ids uuid[];
  expense_ids uuid[];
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

  UPDATE app.mileage_trip AS m SET from_place = '-', to_place = '-'
  WHERE m.company_id = company AND m.expense_id = ANY (expense_ids);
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

-- Deletes what someone who has left never submitted. What was submitted waits for its date.
CREATE FUNCTION app.erase_leaver(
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

-- The only way to erase. Without a person, it takes what is due, in batches. With one, what that person never
-- submitted. It takes no date and no list, so that no call can take anything too early.
--
-- RB017: the company must be the one of the transaction. The policies say so too, but an owner that is a superuser is
-- subject to none. RB018: the person has not left.
CREATE FUNCTION app.erase(
  company uuid, person uuid, most integer, OUT reports integer, OUT expenses integer, OUT receipts integer
)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF (company = nullif(current_setting('app.company_id', true), '')::uuid) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only the company of the transaction is erased' USING ERRCODE = 'RB017';
  END IF;
  IF person IS NULL THEN
    SELECT d.* INTO reports, expenses, receipts FROM app.erase_due(company, most) AS d;
  ELSE
    SELECT l.* INTO reports, expenses, receipts FROM app.erase_leaver(company, person) AS l;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------------------------------------------------

GRANT SELECT ON app.retention_rule, app.retention, app.leaver TO reimbear_app;
REVOKE EXECUTE
  ON FUNCTION app.has_open_report(uuid, uuid), app.without_texts(jsonb), app.erase_receipts(uuid, uuid[]),
    app.erase_due(uuid, integer), app.erase_leaver(uuid, uuid), app.erase(uuid, uuid, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.has_open_report(uuid, uuid), app.erase(uuid, uuid, integer) TO reimbear_app;
