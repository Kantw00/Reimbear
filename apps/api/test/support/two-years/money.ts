import type { PoolClient } from 'pg'
import { encryptSecret } from '../../../src/crypto/secrets.ts'
import { sealBytes } from '../../../src/files/cipher.ts'
import { newSwissIban } from '../payments.ts'

// The bank accounts, the exports and the payments of the reports in the temporary table `w`. See ../two-years.ts.

/** The company's own account has the number 0, and that of each person the number of the person. */
const ACCOUNTS = `
  insert into app.bank_account (
    id, company_id, owner_id, details_encrypted, iban_end, state, entered_by, decided_by, decided_at, created_at
  )
  select pg_temp.id('account', c.company_id, a.n), c.company_id,
    case when a.n > 0 then pg_temp.id('user', c.company_id, a.n) end, coalesce(s.details, 'sealed'),
    coalesce(s.iban_end, '0000'), 'confirmed', pg_temp.id('user', c.company_id, case when a.n > 0 then a.n else 2 end),
    pg_temp.id('user', c.company_id, case when a.n in (0, 2) then 3 else 2 end), now() - interval '720 days',
    now() - interval '725 days'
  from co c cross join lateral generate_series(0, c.people) as a (n)
  left join jsonb_to_recordset($1::jsonb) as s (n int, details text, iban_end text) on c.is_large and s.n = a.n`

/** Each export takes as many reports as the next, in their order, and the numbers of its entries follow. */
const EXPORTS = `
  create temp table exported on commit drop as
  select w.*, 1 + (row_number() over (partition by w.company_id order by w.n) - 1) * c.exports
    / count(*) over (partition by w.company_id) as export_n
  from w join co c on c.company_id = w.company_id where w.reached >= 5;
  create temp table entry on commit drop as
  select e.company_id, e.export_n, pg_temp.id('export', e.company_id, e.export_n) as export_id, e.id as report_id,
    e.owner_id, e.reviewed_at, x.id as expense_id,
    row_number() over (partition by e.company_id order by e.n, x.p) as number
  from exported e join x on x.company_id = e.company_id and x.report_id = e.id;
`
const EXPORT_ROWS = `
  insert into app.export (
    id, company_id, number, entries_encrypted, entry_count, first_entry, last_entry, total, body_sha256, created_by,
    created_at
  )
  select n.export_id, n.company_id, n.export_n, coalesce(decode(s.sealed, 'base64'), 'sealed'), count(*), min(n.number),
    max(n.number), sum(l.booked_gross), sha256(n.export_id::text::bytea), pg_temp.id('user', n.company_id, 2),
    max(n.reviewed_at) + interval '5 days'
  from entry n
  join app.expense_line l on l.company_id = n.company_id and l.expense_id = n.expense_id
  left join jsonb_to_recordset($1::jsonb) as s (id uuid, sealed text) on s.id = n.export_id
  group by n.export_id, n.company_id, n.export_n, s.sealed`
const EXPORT_ITEMS = `
  insert into app.export_item (company_id, expense_id, export_id, entry_number)
  select company_id, expense_id, export_id, number from entry;
  insert into app.counter (company_id, name, value)
  select company_id, 'entry', max(number) from entry group by company_id
  union all select company_id, 'export', max(export_n) from entry group by company_id;
`

/** The entries of the large company, as the server keeps them: `Entry` of @reimbear/exports. */
const ENTRIES = `
  select n.export_id as id, jsonb_agg(jsonb_build_object(
    'number', n.number, 'journal', 'EXP', 'journalName', 'Expenses', 'date', n.reviewed_at::date,
    'receiptDate', e.spent_on, 'receiptRef', case when e.receipt_id is not null then n.number::text end,
    'text', coalesce(e.merchant, 'Trip'), 'expenseId', e.id, 'reportId', n.report_id,
    'employee', jsonb_build_object('id', e.owner_id, 'name', u.name), 'currency', 'CHF',
    'lines', jsonb_build_array(
      pg_temp.entry_line('expense', l.booked_account, l.booked_account_name, l.booked_gross - l.booked_vat, 0, l.vat_rate),
      pg_temp.entry_line('vat', l.booked_vat_account, l.booked_vat_account_name, l.booked_vat, 0, l.vat_rate),
      pg_temp.entry_line('employee', '2002', 'Owed to employees', 0, l.booked_gross, null)
    )) order by n.number)::text as entries
  from entry n
  join co c on c.company_id = n.company_id and c.is_large
  join app.expense e on e.company_id = n.company_id and e.id = n.expense_id
  join app.expense_line l on l.company_id = n.company_id and l.expense_id = n.expense_id
  join auth."user" u on u.id = e.owner_id
  group by n.export_id`
const ENTRY_LINE = `
  create or replace function pg_temp.entry_line(
    kind text, account text, name text, debit bigint, credit bigint, rate integer
  ) returns jsonb language sql immutable as $$
    select jsonb_build_object('kind', kind, 'account', account, 'accountName', name, 'debit', debit, 'credit', credit,
      'vatRate', rate, 'project', null, 'original', null)
  $$`

/**
 * All but the last two payments paid the reports that are reimbursed. The one before the last was cancelled after its file
 * had left, and the last is prepared. Both are of reports that were exported.
 */
const PAYMENTS = `
  create temp table batch on commit drop as
  select c.company_id, c.is_large, b, pg_temp.id('batch', c.company_id, b) as id,
    case c.payments - b when 0 then 'prepared' when 1 then 'cancelled' else 'reimbursed' end as state,
    now() - (c.payments - b) * interval '28 days' as at
  from co c cross join lateral generate_series(1, c.payments) as b;
  create temp table paid on commit drop as
  with counted as (
    select w.*, c.payments, row_number() over (partition by w.company_id, w.state order by w.n) as place,
      count(*) over (partition by w.company_id, w.state) as together
    from w join co c on c.company_id = w.company_id where w.reached >= 5
  ), chosen as (
    select *, 1 + (place - 1) * (payments - 2) / together as b from counted where state = 'reimbursed'
    union all select *, payments - 1 from counted where state = 'exported' and place > 10 and place <= 20
    union all select *, payments from counted where state = 'exported' and place <= 10
  )
  select company_id, b, owner_n, owner_id, id as report_id, total,
    pg_temp.of('payment' || b, owner_id) as payment_id
  from chosen;
`
const PAYMENT_ROWS = `
  insert into app.payment_batch (
    id, company_id, number, state, currency, execute_on, account_id, file_kind, file_encrypted, file_sha256, body_sha256,
    created_by, created_at, closed_by, closed_at, cancel_reason, not_executed_confirmed, first_downloaded_at,
    downloaded_by
  )
  select b.id, b.company_id, b, state, 'CHF', at::date, pg_temp.id('account', b.company_id, 0), 'pain.001',
    coalesce(decode(s.sealed, 'base64'), 'sealed'), sha256('file'), sha256(b.id::text::bytea), accountant, at,
    case when state <> 'prepared' then accountant end, case when state <> 'prepared' then at + interval '1 day' end,
    case when state = 'cancelled' then 'The bank refused it' end, state = 'cancelled',
    case when state <> 'prepared' then at + interval '1 hour' end, case when state <> 'prepared' then accountant end
  from batch b cross join lateral (select pg_temp.id('user', b.company_id, 2) as accountant) as a
  left join jsonb_to_recordset($1::jsonb) as s (id uuid, sealed text) on s.id = b.id`
const PAYMENT_ITEMS = `
  insert into app.payment (id, company_id, batch_id, person_id, account_id, amount)
  select payment_id, company_id, pg_temp.id('batch', company_id, b), owner_id,
    pg_temp.id('account', company_id, owner_n), sum(total)
  from paid group by payment_id, company_id, b, owner_id, owner_n;
  insert into app.payment_item (company_id, payment_id, report_id, person_id, amount, released_at)
  select p.company_id, p.payment_id, p.report_id, p.owner_id, p.total,
    case when b.state = 'cancelled' then b.at + interval '1 day' end
  from paid p join batch b on b.company_id = p.company_id and b.b = p.b;
  insert into app.counter (company_id, name, value) select company_id, 'batch', max(b) from batch group by company_id;
`

/** Writes them. `key` is that of the large company, whose files and accounts the product can open. */
export async function writeMoney(client: PoolClient, key: Buffer, accountIds: readonly string[]): Promise<void> {
  const accounts = accountIds.map((id, n) => {
    const iban = newSwissIban()
    const address = {
      street: 'Rue du Lac',
      buildingNumber: String(n + 1),
      postCode: '1201',
      town: 'Geneva',
      country: 'CH',
    }
    const details = JSON.stringify({ name: n === 0 ? 'Acme Ltd' : `Person ${n}`, iban, address })
    return { n, details: encryptSecret(key, details, `bank_account:${id}`), iban_end: iban.slice(-4) }
  })
  await client.query(ACCOUNTS, [JSON.stringify(accounts)])

  await client.query(EXPORTS)
  await client.query(ENTRY_LINE)
  const { rows } = await client.query<{ id: string; entries: string }>(ENTRIES)
  const seal = (text: string, context: string) => sealBytes(key, Buffer.from(text), context).toString('base64')
  const files = rows.map(({ id, entries }) => ({ id, sealed: seal(entries, `export:${id}`) }))
  await client.query(EXPORT_ROWS, [JSON.stringify(files)])
  await client.query(EXPORT_ITEMS)

  await client.query(PAYMENTS)
  const batches = await client.query<{ id: string }>('select id from batch where is_large')
  // As long as the file for fifty people is.
  const orders = batches.rows.map(({ id }) => ({ id, sealed: seal('x'.repeat(40_000), `payment_batch:${id}`) }))
  await client.query(PAYMENT_ROWS, [JSON.stringify(orders)])
  await client.query(PAYMENT_ITEMS)
}
