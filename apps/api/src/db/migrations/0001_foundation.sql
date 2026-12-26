-- Schemas, privileges and the first business table.
--
-- The roles reimbear_auth, reimbear_app and reimbear_jobs exist when this file runs: the migration runner creates
-- them, because a role needs a password and no password may be written in a file.

-- Nobody gets anything by default. Each role is given what it needs, by name.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO reimbear_auth, reimbear_app, reimbear_jobs', current_database());
END
$$;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Identity (users, sessions, members) for reimbear_auth, business data for reimbear_app, and the job queue for
-- reimbear_jobs, which owns its schema because the queue library creates and upgrades its own tables. The schema
-- is handed over last: an owner of the database that is not a superuser can change nothing in it afterwards.
CREATE SCHEMA auth;
CREATE SCHEMA app;
CREATE SCHEMA pgboss;
REVOKE ALL ON SCHEMA auth, app, pgboss FROM PUBLIC;
ALTER SCHEMA pgboss OWNER TO reimbear_jobs;
GRANT USAGE ON SCHEMA auth TO reimbear_auth;
GRANT USAGE ON SCHEMA app TO reimbear_app;

-- There are no default privileges: every table states its own grants, so a table that must only be read or only
-- be added to never receives more by accident.

-- Every table in the schema app follows the pattern below: a company_id that cannot be null, row-level security
-- enabled and forced, one policy named for all commands, and explicit grants. The setting app.company_id is made by
-- withCompany for one transaction. Outside it the setting is null, or an empty string on a connection that has
-- been used before, and the policy then matches no row.
CREATE TABLE app.company_settings (
  company_id uuid PRIMARY KEY,
  country text NOT NULL CHECK (country IN ('CH', 'FR')),
  currency text NOT NULL CHECK (currency IN ('CHF', 'EUR')),
  locale text NOT NULL CHECK (locale IN ('en', 'fr', 'de', 'it')),
  sso_required boolean NOT NULL DEFAULT false
);
ALTER TABLE app.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON app.company_settings
  FOR ALL TO reimbear_app
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.company_settings TO reimbear_app;
