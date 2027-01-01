-- A company in any country: what it says of itself, its rates by the mile, and no erasure without a period.

-- ---------------------------------------------------------------------------------------------------------------------
-- The settings of a company
-- ---------------------------------------------------------------------------------------------------------------------

-- The application checks that a country, a currency and a time zone exist, and that both it and the database know the
-- zone.
ALTER TABLE app.company_settings
  DROP CONSTRAINT company_settings_country_check,
  DROP CONSTRAINT company_settings_currency_check,
  ADD CONSTRAINT company_settings_country_check CHECK (country ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT company_settings_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  -- Null for a company of before, whose zone is that of the rules of its country. Every new one has its own.
  ADD COLUMN time_zone text CHECK (
    char_length(time_zone) <= 64 AND time_zone ~ '^(UTC|[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)+)$'
  ),
  -- Whether the company ever changed its zone. The view retention_rule says what follows from it.
  ADD COLUMN time_zone_changed boolean NOT NULL DEFAULT false,
  ADD COLUMN distance_unit text NOT NULL DEFAULT 'km' CHECK (distance_unit IN ('km', 'mile')),
  -- How the taxes of a purchase at home are written down. rates: one tax on each line, by its rate. printed: the names
  -- and the amounts of the receipt, all of it cost.
  ADD COLUMN tax_mode text NOT NULL DEFAULT 'rates' CHECK (tax_mode IN ('rates', 'printed'));

-- No country without rules is without a zone. The countries with rules are COUNTRY_CODES of @reimbear/core, as in the
-- view below, and a test compares them.
ALTER TABLE app.company_settings
  ADD CONSTRAINT company_settings_zone_known_check CHECK (time_zone IS NOT NULL OR country IN (
    'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR',
    'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'
  ));

-- The identity role writes them once, with the new company, by its right to insert. It reads none of them.
GRANT UPDATE (time_zone, time_zone_changed, distance_unit, tax_mode) ON app.company_settings TO reimbear_app;

-- ---------------------------------------------------------------------------------------------------------------------
-- Taxes and distances
-- ---------------------------------------------------------------------------------------------------------------------

-- A rate is in hundredths of a percent, and some country has one above 30%.
ALTER TABLE app.vat_rate
  DROP CONSTRAINT vat_rate_rate_check,
  ADD CONSTRAINT vat_rate_rate_check CHECK (rate BETWEEN 0 AND 10000);
ALTER TABLE app.expense_line
  DROP CONSTRAINT expense_line_vat_rate_check,
  ADD CONSTRAINT expense_line_vat_rate_check CHECK (vat_rate BETWEEN 0 AND 10000);

-- What a mile pays, or a kilometre, and never both. With neither, the company went back to the official rate.
ALTER TABLE app.mileage_rate
  ADD COLUMN per_mile text CHECK (per_mile ~ '^[0-9]+(\.[0-9]+)?$'),
  ADD CONSTRAINT mileage_rate_one_unit_check CHECK (num_nonnulls(per_km, per_mile) <= 1);

-- The distance as it was typed, for a trip in miles. The metres beside it are rounded, and serve to compare distances:
-- a rate by the mile is never calculated from them.
ALTER TABLE app.mileage_trip ADD COLUMN hundredths_of_mile integer CHECK (hundredths_of_mile > 0);

-- ---------------------------------------------------------------------------------------------------------------------
-- Exports
-- ---------------------------------------------------------------------------------------------------------------------

-- The day of the export for the company, which a FEC gives as that of the validation. It is written down like the days
-- of the entries, because the company can change its time zone later. Null for an export of before, when the zone was
-- always that of the rules of the country.
ALTER TABLE app.export ADD COLUMN validated_on date;

-- ---------------------------------------------------------------------------------------------------------------------
-- How long receipts are kept
-- ---------------------------------------------------------------------------------------------------------------------

-- The period of each company that has one, and the day it is there. The years are the longer of those that the company
-- chose and those of its country, which are the answers of `retentionYears` of @reimbear/countries. The time zones
-- beside them are TIME_ZONES of @reimbear/core, for a company that has none of its own. A test compares them.
--
-- Without rules for its country, a company has a period only once it has entered one. Until then it has no row here, so
-- nothing of it is ever due: no number of years is long enough everywhere.
--
-- time_zone is the one in which the year is counted that something was sent in. A company that never changed its zone
-- counts in its own. For any other it is the zone furthest ahead, where a year begins first: after a move to the west,
-- what was sent in the first hours of a year would otherwise be due one year earlier than it was before.
--
-- today is the day of a company that never changed its zone. For any other it is that of the zone furthest behind, where
-- a day ends last: after a move to the east, the last day of a period would otherwise end some hours earlier.
CREATE OR REPLACE VIEW app.retention_rule WITH (security_invoker = true) AS
  SELECT
    s.company_id,
    greatest(a.retention_years, c.years) AS years,
    CASE WHEN s.time_zone_changed THEN 'Etc/GMT-14' ELSE coalesce(s.time_zone, c.time_zone) END AS time_zone,
    (now() AT TIME ZONE CASE
      WHEN s.time_zone_changed THEN 'Etc/GMT+12' ELSE coalesce(s.time_zone, c.time_zone)
    END)::date AS today
  FROM app.company_settings AS s
  LEFT JOIN (VALUES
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
  LEFT JOIN app.accounting_settings AS a ON a.company_id = s.company_id
  WHERE greatest(a.retention_years, c.years) IS NOT NULL;

-- RB013, said again because of the companies without a period: a receipt that was submitted goes only by app.erase, and
-- only when a period of its company says that its time has passed. Before, a company without a row in the view above had
-- nothing to refuse the erasure. For a receipt without a last day, the period is counted from its first submission.
CREATE OR REPLACE FUNCTION app.guard_receipt() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND app.is_erasing(TG_RELID) AND EXISTS (
    SELECT FROM app.retention_rule AS t
    WHERE t.company_id = OLD.company_id AND (OLD.locked_at IS NULL OR t.today > coalesce(
      OLD.retain_until,
      make_date(extract(year FROM OLD.locked_at AT TIME ZONE t.time_zone)::integer + t.years, 12, 31)
    ))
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
