import { getTableColumns, type Table } from 'drizzle-orm'
import { expense, expenseLine, expenseTax, mileageTrip } from '../../../src/db/expense-schema.ts'
import { merchantSha256 } from '../../../src/expenses/duplicates.ts'

// The reports of the temporary table `r` with all that they hold, and the expenses that wait with their owner. See
// ../two-years.ts.

/**
 * What decides on each report. `rank` runs from 1 to 900 in every company, from the oldest: most were paid long ago, and
 * those of the last month are on their way. One in five is of the same person, the first who only spends.
 */
export const REPORTS = `
  create temp table r on commit drop as
  with ranked as (
    select c.*, n, n * 900 / c.reports as rank, n % 4 = 0 as single,
      case when n % 5 = 0 then 4 + c.teams else 1 + (n * 13 + n / 50) % c.people end as owner_n
    from co c cross join lateral generate_series(1, c.reports) as n
  ), judged as (
    select *,
      case when rank <= 640 then 'reimbursed' when rank <= 700 then 'exported' when rank <= 780 then 'reviewed'
        when rank <= 820 then 'approved' when rank <= 870 then 'submitted' else 'draft' end as state,
      now() - case when rank <= 640 then 730 - 700 * rank / 640.0 else 30 - 29 * (rank - 640) / 260.0 end
        * interval '1 day' as at,
      case when single then 1 else 3 + (n * 7) % 9 end as least
    from ranked
  )
  select company_id, teams, n, pg_temp.id('report', company_id, n) as id, owner_n, state, at, single, false as plain,
    state = 'draft' and n % 3 = 0 as returned, is_large and n % 20 = 1 and state <> 'submitted' as second,
    -- Five long ones, in five states, take what the others leave. None of them is single.
    least + case when expenses is not null and rank in (101, 750, 801, 850, 890)
        and n % greatest(reports / 900, 1) = 1 % greatest(reports / 900, 1)
      then (expenses - sum(least) over (partition by company_id)) / 5 + case rank when 101
        then (expenses - sum(least) over (partition by company_id)) % 5 else 0 end
      else 0 end as size
  from judged;
`

/** Reports for a change that uses them up: of these people, with nothing found in them. */
export const MORE_REPORTS = `
  create temp table r on commit drop as
  select c.company_id, c.teams, n, pg_temp.id('report', c.company_id, n) as id, o.owner_n, o.state,
    now() - interval '1 hour' + n * interval '1 millisecond' as at, false as single, true as plain, false as returned,
    false as second, o.size
  from co c
  cross join jsonb_to_recordset($1::jsonb) as o (place int, owner_n int, state text, size int)
  cross join lateral (
    select o.place + max(p.number) as n from app.report p where p.company_id = c.company_id
  ) as last`

const PART = "jsonb_build_object('id', id, 'spentOn', day, 'meal', null, 'amount', company_price)"
/** What the policy said of an expense when it was sent: one rule, with the sum of a day, a month or a year. */
const ANSWERS = `jsonb_build_object('currency', 'CHF', 'booking', null, 'amounts', jsonb_build_array(jsonb_build_object(
  'rule', case category_n when 1 then 'meals' when 2 then 'hotels' else 'limit' end, 'level', 'warn',
  'missing', '[]'::jsonb, 'above', null,
  'category', case when category_n > 2 then pg_temp.id('category', company_id, category_n) end,
  'allowed', jsonb_build_array(jsonb_build_object(
    'unit', case category_n when 1 then 'day' when 2 then 'night' when 10 then 'year' else 'month' end, 'meal', null,
    'amount', 50000, 'times', 1, 'limit', 50000, 'by', 'everywhere', 'country', null, 'isOfTeam', false,
    'counted', company_price * 5, 'parts', jsonb_build_array(${Array(5).fill(PART).join(', ')})
  ))
)))`

/** Where each expense is. Those in no report are whole, without a category, or only a receipt that was read. */
export const PLACES = `
  create temp table place on commit drop as
  select r.company_id, pg_temp.id('expense', r.company_id, r.n * 1000 + p) as id, r.id as report_id, r.owner_n, r.state,
    r.at, r.plain, r.returned, 'whole' as part, p,
    row_number() over (partition by r.company_id order by r.n, p) as k
  from r cross join lateral generate_series(1, r.size) as p;
`
export const LOOSE = `
  insert into place
  select c.company_id, pg_temp.id('loose', c.company_id, o * 1000 + p), null, o, 'draft',
    now() - p * interval '7 hours', false, false,
    case p % 4 when 1 then 'receipt' when 2 then 'uncategorised' else 'whole' end, p, 1000000 + o * 20 + p
  from co c cross join lateral generate_series(1, c.people) as o
  -- The person with the most reports has the most of these too.
  cross join lateral generate_series(1, case o when 4 + c.teams then 12 else 3 end) as p;
`
export const MORE_LOOSE = `
  create temp table place on commit drop as
  select c.company_id, gen_random_uuid() as id, null::uuid as report_id, o.owner_n, 'draft' as state,
    now() - o.place * interval '1 second' as at, true as plain, false as returned, 'whole' as part, o.place as p,
    (extract(epoch from now()) * 1000)::bigint % 1000000 + o.place as k
  from co c cross join jsonb_to_recordset($1::jsonb) as o (place int, owner_n int)`

/** An object with the columns of a row, under the names that the code gives them. */
const asJson = (table: Table, alias: string) =>
  `jsonb_build_object(${Object.entries(getTableColumns(table))
    .map(([name, column]) => `'${name}', ${alias}.${column.name}`)
    .join(', ')})`

const field = (value: string) => `jsonb_build_object('value', ${value}, 'certain', true)`

const SHOPS = [
  ...['Café du Port', 'Hotel Lagoon', 'Alpenbahn', 'City Cabs', 'Harbour Fuel', 'Park & Go', 'Paper Corner'],
  ...['Cloud Tools', 'Bright Minds', 'Corner Shop', 'Trattoria Verde', 'Station Kiosk'],
]
const TOWNS = ['Lausanne', 'Bern', 'Zurich', 'Basel', 'Sion']
const sha256 = (...compared: Parameters<typeof merchantSha256>) =>
  `'\\x${merchantSha256(...compared).toString('hex')}'::bytea`

export const EXPENSES = `
  create temp table x on commit drop as
  with drawn as (
    select *, pg_temp.id('user', company_id, owner_n) as owner_id,
      report_id is not null and not plain and k % 25 in (0, 12) as is_trip,
      not plain and k % 9 = 0 and k % 25 not in (0, 12) as is_foreign,
      -- A trip in one's own car gives no receipt.
      not (report_id is not null and not plain and k % 25 in (0, 12)) and (plain or k % 20 <> 0) as has_receipt,
      state <> 'draft' or returned as was_sent
    from place
  ), priced as (
    select *, 10000 + (k * 37 % 200) * 1000 as metres,
      case when is_trip then (10000 + (k * 37 % 200) * 1000) * 70 / 1000 else 500 + k * 7919 % 30000 end as price
    from drawn
  )
  select *, pg_temp.of('receipt', id) as receipt_id, pg_temp.of('reading', id) as reading_id,
    has_receipt and (plain or part = 'receipt' or k % 10 <> 3) as is_read,
    case when is_foreign then round(price * 0.93)::bigint else price end as company_price,
    case when is_foreign then 0 else round(price * 81 / 1081.0)::bigint end as vat,
    (at - (1 + p % 20) * interval '1 day')::date as day,
    case when is_trip then 7 else (array[1, 2, 3, 4, 5, 6, 8, 9, 10, 11])[1 + k % 10] end as category_n,
    (array[${SHOPS.map((shop) => `'${shop}'`)}])[1 + k % 12] as shop,
    (array[${TOWNS.map((town) => `'${town}'`)}])[1 + k % 5] as town,
    case when is_trip then (array[${TOWNS.map((town) => sha256(null, { fromPlace: 'Geneva', toPlace: town }))}])[1 + k % 5]
      else (array[${SHOPS.map((shop) => sha256(shop))}])[1 + k % 12] end as merchant_sha256
  from priced;

  insert into app.receipt (
    id, company_id, owner_id, original_name, media_type, byte_size, sha256, object_key, received_at, preview_state,
    page_count, locked_at, retain_until
  )
  select receipt_id, company_id, owner_id, 'receipt-' || k || '.jpg', 'image/jpeg', 100000 + k % 900000,
    sha256(receipt_id::text::bytea), receipt_id, at - interval '3 days', 'ready', 1, case when was_sent then at end,
    case when was_sent then make_date(extract(year from at)::int + 10, 12, 31) end
  from x where has_receipt;
  insert into app.receipt_page (company_id, receipt_id, page, object_key, width, height, byte_size)
  select company_id, receipt_id, 1, receipt_id || '-1', 1200, 1600, 80000 from x where has_receipt;
  insert into app.reading (id, company_id, receipt_id, state, provider, attempts, fields, created_at, finished_at)
  select reading_id, company_id, receipt_id, 'done', 'anthropic', 1, jsonb_build_object(
      'merchant', ${field('shop')}, 'merchantLatin', null, 'country', ${field("case when is_foreign then 'DE' else 'CH' end")},
      'date', ${field('day')}, 'datePrinted', to_char(day, 'DD.MM.YYYY'), 'total', ${field('price')},
      'currency', ${field("case when is_foreign then 'EUR' else 'CHF' end")},
      'taxes', ${field("jsonb_build_array(jsonb_build_object('label', 'VAT', 'rate', 810, 'amount', vat))")},
      'tip', ${field('0')}, 'kind', ${field("'meal'")}, 'language', 'en'
    ), at - interval '3 days', at - interval '3 days'
  from x where is_read;
  insert into app.reading_use (company_id, reading_id, person_id, at, reserved_tokens, input_tokens, output_tokens)
  select company_id, reading_id, owner_id, at - interval '3 days', 6000, 3200, 400 from x where is_read;

  insert into app.expense (
    id, company_id, owner_id, report_id, kind, spent_on, date_printed, merchant, merchant_sha256, note, category_id,
    project_id, country, currency, amount, currency_digits, company_amount, rate, rate_source, rate_day, receipt_id, reading_id, locked_at,
    version, created_at, updated_at, meal, people, nights, city, city_id, travels_by, from_city, from_city_id, to_city,
    to_city_id, distance_km, booked_on, departs_on, policy_answers
  )
  select id, company_id, owner_id, report_id, case when is_trip then 'mileage' else 'purchase' end,
    case when part <> 'receipt' then day end, case when is_read and part <> 'receipt' then to_char(day, 'DD.MM.YYYY') end,
    case when part <> 'receipt' and not is_trip then shop end, case when part <> 'receipt' then merchant_sha256 end,
    case when k % 3 = 0 and part <> 'receipt' then 'With the team of the customer, visit ' || k end,
    case when part = 'whole' then pg_temp.id('category', company_id, category_n) end,
    case when k % 5 < 2 then pg_temp.id('project', company_id, 1 + k % 40) end,
    case when is_foreign then 'DE' else 'CH' end, case when is_foreign then 'EUR' else 'CHF' end,
    case when part <> 'receipt' then price end, case when part <> 'receipt' then 2 end,
    case when part <> 'receipt' then company_price end,
    case when part = 'receipt' then null when is_foreign then '0.93' else '1' end,
    case when part = 'receipt' then null when is_foreign then 'ecb' else 'same' end, case when is_foreign then day end,
    case when has_receipt then receipt_id end, case when is_read and was_sent then reading_id end,
    case when was_sent then at end, 2, at - interval '3 days' + k * interval '1 millisecond', at,
    case when category_n = 1 then (array['breakfast', 'lunch', 'dinner'])[1 + k % 3] end,
    case when category_n = 1 then case when k % 70 = 0 then 3 else 1 end end, case when category_n = 2 then 1 + k % 3 end,
    case when category_n = 2 then 'Zurich' end, case when category_n = 2 then 2657896 end,
    case when is_flight then 'flight' when category_n = 3 then 'train' end, case when is_flight then 'Geneva' end,
    case when is_flight then 2660646 end, case when is_flight then 'New York' end, case when is_flight then 5128581 end,
    case when is_flight then 6218 end, case when is_flight then day - 20 end, case when is_flight then day + 20 end,
    case when was_sent and category_n in (1, 2, 4, 9, 10) then ${ANSWERS} end
  from x cross join lateral (select category_n = 3 and k % 4 < 2 as is_flight) as f;
  insert into app.expense_line (
    id, company_id, expense_id, position, vat_rate, gross, vat, booked_gross, booked_vat, booked_recoverable,
    booked_percent, booked_account, booked_account_name, booked_vat_account, booked_vat_account_name
  )
  select pg_temp.of('line', x.id), x.company_id, x.id, 1, case when is_foreign or is_trip then 0 else 810 end, price,
    line_vat, case when is_booked then company_price end, case when is_booked then line_vat end,
    case when is_booked then line_vat end, case when is_booked then 100 end, case when is_booked then c.account end,
    case when is_booked then c.account_name end, case when is_booked then c.vat_account end,
    case when is_booked then c.vat_account_name end
  from x
  join app.category c on c.company_id = x.company_id and c.id = pg_temp.id('category', x.company_id, x.category_n)
  cross join lateral (select state in ('reviewed', 'exported', 'reimbursed') as is_booked,
    case when is_trip then 0 else vat end as line_vat) as b
  where part <> 'receipt';
  insert into app.expense_tax (company_id, expense_id, position, label, rate, amount)
  select company_id, id, 1, 'MwSt', 1900, round(price * 19 / 119.0) from x where is_foreign and part <> 'receipt';
  insert into app.mileage_trip (
    company_id, expense_id, owner_id, vehicle_id, from_place, to_place, metres, year, metres_before, rule, rule_source,
    rule_from
  )
  select company_id, id, owner_id, pg_temp.of('vehicle', owner_id), 'Geneva',
    town, metres, extract(year from day),
    case when was_sent then (sum(metres) over (
      partition by company_id, owner_id, extract(year from day), was_sent order by day, k
    )) - metres end,
    case when was_sent then jsonb_build_object('kind', 'rate', 'currency', 'CHF', 'perKm', '0.70', 'includesFuel', null,
      'roundsUpKilometre', false, 'vehicle', jsonb_build_object(
        'registration', 'GE ' || 100000 + owner_n, 'kind', 'car', 'optionId', null, 'electric', false)) end,
    'company', (now() - interval '740 days')::date
  from x where is_trip;

  insert into app.rule_finding (company_id, expense_id, report_id, round, kind, level, rule, other_expense_id, explanation)
  select company_id, id, report_id, 1, f.kind, 'warn', f.rule, f.other, f.explanation
  from x cross join lateral (
    select 'typed-by-hand' as kind, null::jsonb as rule, null::uuid as other, null as explanation
      where not is_read and not is_trip
    union all
    select 'limit', jsonb_build_object('kind', 'limit', 'category', pg_temp.id('category', company_id, 1), 'amount', 12000,
      'level', 'warn'), null, 'The whole team was there' where k % 15 = 0
    union all
    select 'duplicate', jsonb_build_object('kind', 'duplicate', 'level', 'warn'),
      pg_temp.id('expense', company_id, 1001), null where k % 40 = 7
  ) as f
  where was_sent and not plain;
`

const step = (action: string, from: string, to: string, actor: string, at: string, reason = 'null') =>
  `('${action}', ${from}, '${to}', ${actor}, ${at}, ${reason})`

export const WAY = `
  create temp table w on commit drop as
  select r.*, pg_temp.id('user', company_id, owner_n) as owner_id,
    pg_temp.id('user', company_id, 4 + (owner_n + 1) % teams) as approver_id,
    pg_temp.id('user', company_id, 4 + (owner_n + 3) % teams) as second_id,
    pg_temp.id('user', company_id, 2 + n % 2) as accountant_id,
    array_position(array['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed'], state) as reached,
    least(at + interval '1 day', now()) as approved_at, least(at + interval '3 days', now()) as reviewed_at,
    least(at + interval '8 days', now()) as exported_at, least(at + interval '12 days', now()) as reimbursed_at,
    (select sum(company_price) from x where x.report_id = r.id and x.company_id = r.company_id) as total,
    case when single then (
      select case when is_trip then 'Geneva – Zurich' else shop end from x
      where x.report_id = r.id and x.company_id = r.company_id
    ) else (array['Visit to Zurich', 'Trade fair in Basel', 'Customers in Bern', 'Training in Lausanne'])[1 + n % 4]
      || ' ' || n end as title
  from r;

  insert into app.report (
    id, company_id, owner_id, number, title, state, round, level, needs_second, currency, total, submitted_at,
    approved_at, reviewed_at, exported_at, reimbursed_at, version, created_at, single
  )
  select id, company_id, owner_id, n, title, state, case when returned then 2 else 1 end,
    case when second and reached > 1 then 2 else 1 end, second and reached > 1, 'CHF',
    case when reached > 1 or returned then total end, case when reached > 1 then at end,
    case when reached > 2 then approved_at end, case when reached > 3 then reviewed_at end,
    case when reached > 4 then exported_at end, case when reached > 5 then reimbursed_at end,
    reached + returned::int * 2, at - interval '3 days', single
  from w;
  insert into app.report_step (company_id, report_id, round, action, from_state, to_state, actor_id, at, reason)
  select company_id, id, 1, s.action, s.from_state, s.to_state, s.actor, s.at, s.reason
  from w cross join lateral (values
    ${[
      step('create', 'null', 'draft', 'owner_id', "w.at - interval '3 days'"),
      step('submit', "'draft'", 'submitted', 'owner_id', 'w.at'),
      step('approve', "'submitted'", 'approved', 'approver_id', 'approved_at'),
      step('review', "'approved'", 'reviewed', 'accountant_id', 'reviewed_at'),
      step('export', "'reviewed'", 'exported', 'accountant_id', 'exported_at'),
      step('reimburse', "'exported'", 'reimbursed', 'accountant_id', 'reimbursed_at'),
    ].join(',\n    ')},
    ${step('ask-correction', "'submitted'", 'draft', 'approver_id', 'approved_at', "'Which customer was it?'")}
  ) as s (action, from_state, to_state, actor, at, reason)
  where case s.action when 'create' then true when 'ask-correction' then returned
    when 'submit' then returned or reached > 1
    else reached >= array_position(
      array['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed'], s.to_state) end;
  insert into app.approval (company_id, report_id, round, level, actor_id, decision, reason, decided_at)
  select company_id, id, 1, 1, approver_id, case when returned then 'correction' else 'approved' end,
    case when returned then 'Which customer was it?' end, approved_at
  from w where returned or reached > 2
  union all
  select company_id, id, 1, 2, second_id, 'approved', null, approved_at from w where second and reached > 2;
  insert into app.report_comment (company_id, report_id, expense_id, author_id, body, created_at)
  select company_id, id, case when n % 2 = 0 then pg_temp.id('expense', company_id, n * 1000 + 1) end,
    case c when 1 then approver_id else owner_id end,
    case c when 1 then 'Who was there with you?' else 'The two of them from the workshop.' end,
    at + c * interval '1 hour'
  from w cross join generate_series(1, 2) as c where not plain and n % 3 = 0 and (reached > 1 or returned);
  insert into app.expense_change (company_id, expense_id, report_id, round, actor_id, at, before, after)
  select company_id, pg_temp.id('expense', company_id, n * 1000 + 1), id, 1, accountant_id, reviewed_at,
    '{"categoryId": null}', '{"categoryId": null}'
  from w where not plain and reached > 3 and n % 7 = 0;

  insert into app.report_submission (company_id, report_id, round, total, content, sha256, at)
  select company_id, id, 1, total, content, sha256(content::text::bytea), at
  from w cross join lateral (
    select jsonb_build_object('title', w.title, 'expenses', jsonb_agg(jsonb_build_object(
      'row', ${asJson(expense, 'e')},
      'lines', (select jsonb_agg(${asJson(expenseLine, 'l')}) from app.expense_line l
        where l.company_id = e.company_id and l.expense_id = e.id),
      'taxes', (select coalesce(jsonb_agg(${asJson(expenseTax, 't')}), '[]') from app.expense_tax t
        where t.company_id = e.company_id and t.expense_id = e.id),
      'trip', (select ${asJson(mileageTrip, 'm')} from app.mileage_trip m
        where m.company_id = e.company_id and m.expense_id = e.id),
      'reading', (select g.fields from app.reading g where g.company_id = e.company_id and g.id = e.reading_id),
      'findings', (select coalesce(jsonb_agg(jsonb_build_object('kind', f.kind, 'level', f.level, 'rule', f.rule,
        'otherExpenseId', f.other_expense_id, 'explanation', f.explanation)), '[]') from app.rule_finding f
        where f.company_id = e.company_id and f.expense_id = e.id),
      'receiptSha256', encode(sha256(e.receipt_id::text::bytea), 'hex')
    ) order by e.spent_on, e.created_at)) as content
    from app.expense e where e.company_id = w.company_id and e.report_id = w.id
  ) as s
  where returned or reached > 1;
  insert into app.counter (company_id, name, value) select company_id, 'report', max(n) from w group by company_id
  on conflict (company_id, name) do update set value = excluded.value;
`
