-- The report in which a finding was made. An expense that came back can be sent in another report, whose rounds have the
-- same numbers: what was found in the first one says nothing of the second.
ALTER TABLE app.rule_finding
  ADD COLUMN report_id uuid,
  ADD FOREIGN KEY (company_id, report_id) REFERENCES app.report (company_id, id) ON DELETE RESTRICT;

-- It is always the report that holds the expense, so whoever writes a finding does not say it.
CREATE FUNCTION app.set_finding_report() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  NEW.report_id := (
    SELECT e.report_id FROM app.expense AS e WHERE e.company_id = NEW.company_id AND e.id = NEW.expense_id
  );
  RETURN NEW;
END
$$;
CREATE TRIGGER set_finding_report BEFORE INSERT ON app.rule_finding
  FOR EACH ROW EXECUTE FUNCTION app.set_finding_report();
