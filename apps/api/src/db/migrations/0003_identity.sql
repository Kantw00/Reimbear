-- People, companies, sign-in and single sign-on, for the role reimbear_auth.
--
-- The rows that belong to one company are isolated by row-level security as in the schema app. The others belong to a
-- person or to the server, and only the identity role reaches them.

GRANT USAGE ON SCHEMA app TO reimbear_auth;

-- ---------------------------------------------------------------------------------------------------------------------
-- The settings of a company: every country and currency of the product
-- ---------------------------------------------------------------------------------------------------------------------

-- These two lists are COUNTRY_CODES and CURRENCIES of @reimbear/core. A test compares them.
ALTER TABLE app.company_settings
  DROP CONSTRAINT company_settings_country_check,
  DROP CONSTRAINT company_settings_currency_check,
  ADD CONSTRAINT company_settings_country_check CHECK (country IN (
    'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR',
    'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'
  )),
  ADD CONSTRAINT company_settings_currency_check CHECK (currency IN (
    'CHF', 'CZK', 'DKK', 'EUR', 'HUF', 'PLN', 'RON', 'SEK'
  ));

-- ---------------------------------------------------------------------------------------------------------------------
-- People and companies
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE auth."user" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- As the person typed it, and in the form that says whose it is.
  email text NOT NULL CHECK (char_length(email) <= 254),
  email_normalized text NOT NULL UNIQUE CHECK (email_normalized = lower(email_normalized)),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'fr', 'de', 'it')),
  email_verified_at timestamptz,
  -- Null for an account that only uses single sign-on.
  password_hash text,
  password_changed_at timestamptz,
  -- When an account that only used single sign-on got its first password, by a link to its mailbox. That password opens
  -- no company whose provider answers for the address: whoever the provider shuts out must stay out.
  password_added_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth.company (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  -- Written by auth.keep_company_invariants, below.
  membership_epoch bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Removing a member marks the row: the history stays, and single sign-on cannot make the person a member again.
CREATE TABLE auth.membership (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES auth.company (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE RESTRICT,
  roles text[] NOT NULL CHECK (
    cardinality(roles) >= 1 AND roles <@ ARRAY['employee', 'manager', 'accountant', 'admin']
  ),
  -- May sign in with a password when the company requires single sign-on.
  emergency_access boolean NOT NULL DEFAULT false,
  -- 'founder' is the person who created the company.
  origin text NOT NULL CHECK (origin IN ('founder', 'invitation', 'sso')),
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id),
  CONSTRAINT membership_emergency_access_check CHECK (
    NOT emergency_access OR ('admin' = ANY (roles) AND removed_at IS NULL)
  )
);
CREATE INDEX membership_active_user_id_idx ON auth.membership (user_id) WHERE removed_at IS NULL;

CREATE TABLE auth.invitation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES auth.company (id) ON DELETE CASCADE,
  email_normalized text NOT NULL CHECK (email_normalized = lower(email_normalized)),
  roles text[] NOT NULL CHECK (
    cardinality(roles) >= 1 AND roles <@ ARRAY['employee', 'manager', 'accountant', 'admin']
  ),
  token_hash bytea NOT NULL UNIQUE,
  invited_by uuid REFERENCES auth."user" (id) ON DELETE SET NULL,
  locale text NOT NULL CHECK (locale IN ('en', 'fr', 'de', 'it')),
  -- The team that the person enters, in app.team, which is made later. There is no reference: the team may be archived
  -- by then, and is looked up again.
  team_id uuid,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES auth."user" (id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX invitation_open_email_key ON auth.invitation (company_id, email_normalized)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- Single sign-on
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE auth.sso_provider (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES auth.company (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('saml', 'oidc')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  enabled boolean NOT NULL DEFAULT true,
  -- Whether a person whom the provider vouches for becomes a member at the first sign-in.
  auto_provision boolean NOT NULL DEFAULT true,
  saml_idp_entity_id text,
  saml_sso_url text,
  saml_certificates text[] CHECK (cardinality(saml_certificates) BETWEEN 1 AND 3),
  saml_require_signed text CHECK (saml_require_signed IN ('assertion', 'response', 'both')),
  saml_email_attribute text,
  saml_name_attribute text,
  oidc_issuer text,
  oidc_client_id text,
  oidc_client_secret_encrypted text,
  oidc_email_claim text,
  -- Raised by each change of the configuration. The provider is tested when tested_version equals it.
  config_version integer NOT NULL DEFAULT 1,
  tested_version integer,
  tested_at timestamptz,
  tested_by uuid REFERENCES auth."user" (id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth."user" (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, company_id),
  CONSTRAINT sso_provider_configuration_check CHECK (
    CASE kind
      WHEN 'saml' THEN num_nulls(saml_idp_entity_id, saml_sso_url, saml_certificates, saml_require_signed) = 0
      WHEN 'oidc' THEN num_nulls(oidc_issuer, oidc_client_id, oidc_client_secret_encrypted) = 0
    END
  )
);

CREATE TABLE auth.sso_domain (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES auth.company (id) ON DELETE CASCADE,
  domain text NOT NULL CHECK (domain = lower(domain) AND char_length(domain) BETWEEN 1 AND 253),
  -- What the company publishes in its DNS to prove that the domain is its own.
  challenge text NOT NULL,
  verified_at timestamptz,
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, domain),
  FOREIGN KEY (provider_id, company_id) REFERENCES auth.sso_provider (id, company_id) ON DELETE CASCADE
);
CREATE INDEX sso_domain_verified_domain_idx ON auth.sso_domain (domain) WHERE verified_at IS NOT NULL;

-- Who a person is at a provider. The subject is the name that the provider never gives to someone else.
CREATE TABLE auth.sso_identity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES auth.sso_provider (id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 512),
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at timestamptz,
  UNIQUE (provider_id, subject),
  UNIQUE (provider_id, user_id)
);

-- A sign-in that was started at a provider and has not come back yet.
CREATE TABLE auth.sso_flow (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES auth.sso_provider (id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('sign-in', 'test')),
  -- That of the provider when the flow started.
  config_version integer NOT NULL,
  -- SAML has a request id. OpenID Connect has a state, a nonce and a PKCE verifier.
  request_id text,
  state_hash bytea UNIQUE,
  nonce text,
  pkce_verifier_encrypted text,
  -- The hash of the cookie of the browser that started the flow, the only one that may finish it.
  browser_hash bytea NOT NULL,
  -- A path of this site: a slash, then visible ASCII characters, without what a browser could read as another site.
  return_to text NOT NULL CHECK (return_to ~ '^/[\x21-\x7e]*$' AND return_to !~ '//|[\\#]'),
  -- The language in which the sign-in was started, if it is known.
  locale text CHECK (locale IN ('en', 'fr', 'de', 'it')),
  started_by uuid REFERENCES auth."user" (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  UNIQUE (provider_id, request_id)
);

-- The assertions already used, so that none is used twice.
CREATE TABLE auth.sso_assertion_seen (
  provider_id uuid NOT NULL REFERENCES auth.sso_provider (id) ON DELETE CASCADE,
  key text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (provider_id, key)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Sessions, second factor and tokens
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE auth.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('password', 'password+totp', 'password+recovery', 'saml', 'oidc')),
  -- The provider that the person came from, and the company of that provider.
  sso_provider_id uuid,
  sso_company_id uuid,
  -- The wrong codes and passwords typed in this session.
  failures integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  -- Two values or none: a foreign key does not check a pair that is half null.
  CONSTRAINT session_sso_check CHECK (
    num_nonnulls(sso_provider_id, sso_company_id) = CASE WHEN method IN ('saml', 'oidc') THEN 2 ELSE 0 END
  ),
  FOREIGN KEY (sso_provider_id, sso_company_id) REFERENCES auth.sso_provider (id, company_id) ON DELETE CASCADE
);
CREATE INDEX session_active_user_id_idx ON auth.session (user_id) WHERE revoked_at IS NULL;

-- The password sessions that used emergency access, and in which company.
CREATE TABLE auth.session_emergency_use (
  session_id uuid PRIMARY KEY REFERENCES auth.session (id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES auth.company (id) ON DELETE CASCADE,
  used_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth.totp (
  user_id uuid PRIMARY KEY REFERENCES auth."user" (id) ON DELETE CASCADE,
  secret_encrypted text NOT NULL,
  confirmed_at timestamptz,
  -- The step of the last code that was accepted. No code of that step or of an earlier one works again.
  last_step bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth.recovery_code (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);

CREATE TABLE auth.email_token (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify-email', 'reset-password')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The key is a keyed hash, so the table names nobody. `pending` is how many of the counted attempts have no outcome yet.
CREATE TABLE auth.rate_limit (
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  count integer NOT NULL,
  pending integer NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------------------------------------------------

-- No company, membership or invitation is ever deleted by the product.
GRANT SELECT, INSERT, UPDATE (name, membership_epoch) ON auth.company TO reimbear_auth;
GRANT SELECT, INSERT, UPDATE ON auth.membership, auth.invitation TO reimbear_auth;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON auth."user", auth.sso_provider, auth.sso_domain, auth.sso_identity, auth.sso_flow, auth.sso_assertion_seen,
     auth.session, auth.session_emergency_use, auth.totp, auth.recovery_code, auth.email_token, auth.rate_limit
  TO reimbear_auth;

-- Requiring single sign-on is a decision about identity, and deleting the settings would undo it.
REVOKE UPDATE, DELETE ON app.company_settings FROM reimbear_app;
GRANT UPDATE (country, currency, locale) ON app.company_settings TO reimbear_app;
GRANT SELECT (company_id, sso_required, locale), INSERT, UPDATE (sso_required) ON app.company_settings
  TO reimbear_auth;
GRANT SELECT, INSERT ON app.audit_event, app.company_key TO reimbear_auth;

-- ---------------------------------------------------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------------------------------------------------

-- With a policy in the database, a query that forgets the company returns nothing instead of every company.
ALTER TABLE auth.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.membership FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON auth.membership
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE auth.invitation ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.invitation FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON auth.invitation
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE auth.sso_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.sso_provider FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON auth.sso_provider
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

ALTER TABLE auth.sso_domain ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.sso_domain FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON auth.sso_domain
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

-- Four reads look across companies, each through a setting that withPerson or withSsoDomain makes for one read-only
-- transaction: the companies of a person, the providers that know that person, and the providers that serve a verified
-- domain, with that domain.
CREATE POLICY own_person ON auth.membership
  FOR SELECT TO reimbear_auth
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY discovery ON auth.sso_domain
  FOR SELECT TO reimbear_auth
  USING (verified_at IS NOT NULL AND domain = nullif(current_setting('app.sso_domain', true), ''));
-- The policies of sso_domain apply inside this one: only a domain that the reader may see counts.
CREATE POLICY discovery ON auth.sso_provider
  FOR SELECT TO reimbear_auth
  USING (enabled AND EXISTS (SELECT FROM auth.sso_domain AS d WHERE d.provider_id = sso_provider.id));
CREATE POLICY own_identity ON auth.sso_provider
  FOR SELECT TO reimbear_auth
  USING (enabled AND EXISTS (
    SELECT FROM auth.sso_identity AS i
    WHERE i.provider_id = sso_provider.id AND i.user_id = nullif(current_setting('app.user_id', true), '')::uuid
  ));

-- The three columns that the identity role may read hold nothing private, and sign-in needs them across companies.
CREATE POLICY identity_read ON app.company_settings
  FOR SELECT TO reimbear_auth
  USING (true);
CREATE POLICY identity_insert ON app.company_settings
  FOR INSERT TO reimbear_auth
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
CREATE POLICY identity_update ON app.company_settings
  FOR UPDATE TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

-- A change of members or of sign-in writes its event in its own transaction.
CREATE POLICY identity_company ON app.audit_event
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
CREATE POLICY identity_company ON app.company_key
  FOR ALL TO reimbear_auth
  USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);

-- ---------------------------------------------------------------------------------------------------------------------
-- What stays true of every company
-- ---------------------------------------------------------------------------------------------------------------------

-- A company always has an administrator. While it requires single sign-on, it also has an administrator with emergency
-- access, and an enabled provider with a verified domain whose present configuration was tested. Checked at commit:
-- RB001, RB002 and RB003 say which one would no longer hold.
CREATE FUNCTION auth.keep_company_invariants() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
DECLARE
  -- Not named "company", which PostgreSQL would read as the table.
  changed_company_id uuid := CASE TG_OP WHEN 'INSERT' THEN NEW.company_id ELSE OLD.company_id END;
BEGIN
  -- This write makes two changes of one company wait for each other, each then seeing what the other committed. A
  -- transaction on an older snapshot, which could not see it, fails here with 40001.
  UPDATE auth.company SET membership_epoch = membership_epoch + 1 WHERE id = changed_company_id;
  -- The company itself is being deleted.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- PostgreSQL carries out ON DELETE CASCADE and SET NULL as the owner of the table, and runs this trigger as that
  -- owner too. An owner that is subject to row-level security sees no row below, and changes none by itself. The
  -- change needs no check: it follows the deletion of a provider, which is checked as the role that made it, or that
  -- of a person who tested or created a provider, on which nothing here depends.
  IF current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class AS c WHERE c.oid = TG_RELID)
    AND row_security_active('auth.membership')
  THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT FROM auth.membership AS m
    WHERE m.company_id = changed_company_id AND m.removed_at IS NULL AND 'admin' = ANY (m.roles)
  ) THEN
    RAISE EXCEPTION 'The company would have no administrator' USING ERRCODE = 'RB001';
  END IF;

  IF NOT EXISTS (
    SELECT FROM app.company_settings AS s WHERE s.company_id = changed_company_id AND s.sso_required
  ) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT FROM auth.membership AS m
    WHERE m.company_id = changed_company_id AND m.removed_at IS NULL AND m.emergency_access
  ) THEN
    RAISE EXCEPTION 'The company requires single sign-on and would have no emergency administrator'
      USING ERRCODE = 'RB002';
  END IF;

  IF NOT EXISTS (
    SELECT FROM auth.sso_provider AS p
    WHERE p.company_id = changed_company_id AND p.enabled AND p.tested_version = p.config_version
      AND EXISTS (SELECT FROM auth.sso_domain AS d WHERE d.provider_id = p.id AND d.verified_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'The company requires single sign-on and would have no tested provider with a verified domain'
      USING ERRCODE = 'RB003';
  END IF;
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.keep_company_invariants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.keep_company_invariants() TO reimbear_auth;

-- An administrator with emergency access is an active administrator, so the first condition covers both.
CREATE CONSTRAINT TRIGGER keep_company_invariants
  AFTER UPDATE OR DELETE ON auth.membership
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.removed_at IS NULL AND 'admin' = ANY (OLD.roles))
  EXECUTE FUNCTION auth.keep_company_invariants();
CREATE CONSTRAINT TRIGGER keep_company_invariants
  AFTER UPDATE OR DELETE ON auth.sso_provider
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION auth.keep_company_invariants();
CREATE CONSTRAINT TRIGGER keep_company_invariants
  AFTER UPDATE OR DELETE ON auth.sso_domain
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION auth.keep_company_invariants();
CREATE CONSTRAINT TRIGGER keep_company_invariants
  AFTER INSERT OR UPDATE OF sso_required ON app.company_settings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.sso_required)
  EXECUTE FUNCTION auth.keep_company_invariants();
