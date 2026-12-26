// The people and the settings of each company of the temporary table `co`. See ../two-years.ts.

/** Functions of the session that all the parts use. An id follows from what it names, so that any part can write it. */
export const FUNCTIONS = `
  create or replace function pg_temp.id(kind text, company uuid, n bigint) returns uuid
    language sql immutable as $$ select md5(kind || company || n)::uuid $$;
  create or replace function pg_temp.of(kind text, id uuid) returns uuid
    language sql immutable as $$ select md5(kind || id)::uuid $$;
`

export type Size = {
  company_id: string
  name: string
  people: number
  teams: number
  reports: number
  /** The expenses in reports. A few reports take what the others leave. Null for as many as the reports have. */
  expenses: number | null
  exports: number
  payments: number
  notices: number
  events: number
  changes: number
  /** Whether what is encrypted and hashed is real. In the others nobody reads it. */
  is_large: boolean
}

export const COMPANIES = `
  create temp table co on commit drop as
  select * from jsonb_to_recordset($1::jsonb) as c (
    company_id uuid, name text, people int, teams int, reports int, expenses int, exports int, payments int,
    notices int, events int, changes int, is_large boolean
  )`

/** The administrator is the first, then come two accountants, a manager for each team, and those who only spend. */
export const PEOPLE = `
  insert into auth.company (id, name) select company_id, name from co;
  insert into app.company_settings (company_id, country, currency, locale) select company_id, 'CH', 'CHF', 'en' from co;

  -- Two more have left.
  create temp table person on commit drop as
  select c.company_id, c.is_large, p as n, pg_temp.id('user', c.company_id, p) as id, p > c.people as has_left,
    1 + (p + 1) % c.teams as team_n,
    case when p = 1 then 'admin' when p <= 3 then 'accountant' when p <= 3 + c.teams then 'manager' else 'employee' end
      as role
  from co c cross join lateral generate_series(1, c.people + 2) as p;

  insert into auth."user" (id, email, email_normalized, name, email_verified_at, password_changed_at)
  select id, address, address,
    (array['Ada', 'Ben', 'Cleo', 'Dan', 'Elsa', 'Finn', 'Gwen', 'Hugo', 'Ines', 'Jan', 'Kira'])[1 + n % 11] || ' '
      || (array['Amsler', 'Berger', 'Conti', 'Dubois', 'Egger', 'Favre', 'Graf'])[1 + n % 7],
    now(), now()
  from person cross join lateral (select 'person-' || n || '@' || company_id || '.example' as address) as a;
  insert into auth.membership (id, company_id, user_id, roles, origin, removed_at, created_at)
  select pg_temp.of('member', id), company_id, id, array[role], case n when 1 then 'founder' else 'invitation' end,
    case when has_left then now() - interval '90 days' end, now() - interval '740 days'
  from person;
  insert into auth.invitation (company_id, email_normalized, roles, token_hash, locale, expires_at, accepted_at)
  select company_id, 'person-' || n || '@' || company_id || '.example', array[role],
    sha256(id::text::bytea), 'en', now() - interval '730 days', now() - interval '735 days'
  from person where n > 1;
  -- One a month for each, over two years.
  insert into auth.session (token_hash, user_id, method, created_at, idle_expires_at, absolute_expires_at, revoked_at)
  select sha256((id::text || s)::bytea), id, 'password+totp', now() - s * interval '30 days',
    now() - s * interval '30 days', now() - s * interval '30 days', now() - s * interval '30 days'
  from person cross join generate_series(1, 24) as s;

  insert into app.team (id, company_id, name, manager_id, newcomers)
  select pg_temp.id('team', company_id, t), company_id, 'Team ' || t, pg_temp.id('user', company_id, 3 + t), t = 1
  from co cross join lateral generate_series(1, teams) as t;
  insert into app.person_settings (company_id, user_id, team_id, reading_seen_at)
  select company_id, id, pg_temp.id('team', company_id, team_n), now() - interval '700 days' from person;
`

export const SETTINGS = `
  insert into app.accounting_settings (
    company_id, retention_years, second_approval_above, employees_account, employees_account_name, journal, journal_name
  ) select company_id, 10, 500000, '2002', 'Owed to employees', 'EXP', 'Expenses' from co;
  insert into app.category (
    id, company_id, name, kind, account, account_name, vat_account, vat_account_name, position, needs_attendees
  )
  select pg_temp.id('category', company_id, position), company_id, k.name, kind, 5800 + position, k.name, '1171',
    'Recoverable VAT', position, false
  from co cross join unnest(
    array['Meals', 'Hotel', 'Train and flight', 'Taxi and public transport', 'Fuel', 'Parking and tolls', 'Mileage',
      'Office supplies', 'Software and phone', 'Training', 'Other'],
    array['meal', 'hotel', 'train', 'taxi', 'fuel', 'parking', null, 'office', 'software', 'training', null]
  ) with ordinality as k (name, kind, position);
  insert into app.project (id, company_id, name, code)
  select pg_temp.id('project', company_id, p), company_id, 'Project ' || p, 'P-' || p
  from co cross join generate_series(1, 40) as p;
  insert into app.expense_rule (company_id, kind, category_id, amount, days, level)
  select company_id, kind, case when category > 0 then pg_temp.id('category', company_id, category) end, amount, days,
    'warn'
  from co cross join (values
    ('duplicate', 0, null, null), ('receipt-required', 0, 0, null), ('max-delay', 0, null, 90),
    ('limit', 1, 12000, null), ('limit', 2, 25000, null)
  ) as k (kind, category, amount, days);
  insert into app.vehicle (id, company_id, owner_id, name, registration, kind)
  select pg_temp.of('vehicle', id), company_id, id, 'My car', 'GE ' || 100000 + n, 'car' from person;
  insert into app.mileage_rate (id, company_id, vehicle_kind, from_day, per_km)
  select pg_temp.id('rate', company_id, 1), company_id, 'car', (now() - interval '740 days')::date, '0.70' from co;
  insert into app.reading_settings (company_id, state, key_encrypted, key_end, set_by, set_at)
  select company_id, 'working', 'sealed', '1234', pg_temp.id('user', company_id, 1), now() from co;
  insert into app.company_look (company_id, draft, published, published_at, published_by, version)
  select company_id, look, look, now(), pg_temp.id('user', company_id, 1), 1
  from co cross join lateral (select jsonb_build_object(
    'name', name, 'primary', '#1d4ed8', 'accent', '#0f766e', 'welcome', 'Welcome', 'footer', name, 'showBear', false
  ) as look) as l;
`
