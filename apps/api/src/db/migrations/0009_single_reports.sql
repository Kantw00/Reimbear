-- An expense can be sent on its own. Reimbear then makes a report for that one expense, and it goes the way of any other.
ALTER TABLE app.report ADD COLUMN single boolean NOT NULL DEFAULT false;

-- RB011: such a report never holds a second expense.
CREATE FUNCTION app.guard_alone() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  joined record;
BEGIN
  SELECT r.single INTO joined
  FROM app.report AS r
  WHERE r.company_id = NEW.company_id AND r.id = NEW.report_id;
  -- One that is not committed yet could be there when the reference is checked, and would then not have been judged.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The report of this expense does not exist' USING ERRCODE = '23503';
  END IF;
  IF joined.single THEN
    -- Two expenses that join at the same moment wait for each other, so that the second sees the first.
    PERFORM FROM app.report AS r
    WHERE r.company_id = NEW.company_id AND r.id = NEW.report_id
    FOR NO KEY UPDATE;
    IF EXISTS (
      SELECT FROM app.expense AS e
      WHERE e.company_id = NEW.company_id AND e.report_id = NEW.report_id AND e.id <> NEW.id
    ) THEN
      RAISE EXCEPTION 'The report of an expense that is sent on its own holds no other' USING ERRCODE = 'RB011';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
-- Triggers fire in the order of their names. This one comes before guard_expense, which shares the lock on the report:
-- two expenses that both held it so would then wait for each other for ever.
CREATE TRIGGER guard_alone BEFORE INSERT OR UPDATE OF report_id ON app.expense
  FOR EACH ROW WHEN (NEW.report_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_alone();

-- RB014: a report does not become one of a single expense, or stop being one. RB011: it is not sent without its expense.
CREATE FUNCTION app.guard_single_report() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  IF NEW.single <> OLD.single THEN
    RAISE EXCEPTION 'Whether a report is that of a single expense never changes' USING ERRCODE = 'RB014';
  END IF;
  IF NEW.state = 'submitted' AND OLD.state = 'draft' AND NOT EXISTS (
    SELECT FROM app.expense AS e WHERE e.company_id = NEW.company_id AND e.report_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'The report of an expense that is sent on its own holds that expense' USING ERRCODE = 'RB011';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_single_report BEFORE UPDATE ON app.report
  FOR EACH ROW WHEN (OLD.single OR NEW.single)
  EXECUTE FUNCTION app.guard_single_report();
