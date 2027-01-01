import { readdir, readFile } from 'node:fs/promises'
import { COUNTRY_CODES, TIME_ZONES } from '@reimbear/core'
import { retentionYears } from '@reimbear/countries'
import pg from 'pg'
import { expect, onTestFinished, test } from 'vitest'
import { migrate } from '../src/db/migrate.ts'
import { createTestDatabase } from './support/postgres.ts'

const MIGRATIONS = new URL('../src/db/migrations/', import.meta.url)
const THIS_ONE = '0016_any_country.sql'

test('a company of version 1.0 keeps all that it had, and its period, its zone and its day stay the same', async () => {
  const database = await createTestDatabase({ empty: true })
  const [owner, superuser] = [database.ownerUrl, database.superuserUrl].map(
    (connectionString) => new pg.Client({ connectionString }),
  ) as [pg.Client, pg.Client]
  onTestFinished(async () => {
    await Promise.all([owner.end(), superuser.end()])
    await database.drop()
  })
  await Promise.all([owner.connect(), superuser.connect()])

  // The database as the version before left it, with a company in each country that it knew.
  await owner.query(
    'create table public.schema_migration (name text primary key, applied_at timestamptz default now())',
  )
  const before = (await readdir(MIGRATIONS)).filter((file) => file.endsWith('.sql') && file < THIS_ONE).sort()
  for (const file of before) {
    await owner.query(await readFile(new URL(file, MIGRATIONS), 'utf8'))
    await owner.query('insert into public.schema_migration (name) values ($1)', [file])
  }
  for (const [index, country] of COUNTRY_CODES.entries()) {
    const values = [country, index % 2 === 0 ? null : 12]
    await superuser.query(
      `with made as (
         insert into app.company_settings (company_id, country, currency, locale)
         values (gen_random_uuid(), $1, 'EUR', 'en') returning company_id
       )
       insert into app.accounting_settings (company_id, retention_years) select company_id, $2::smallint from made`,
      values,
    )
  }
  const rows = async (text: string) => (await superuser.query(text)).rows
  const settings = () =>
    rows('select company_id, country, currency, locale, sso_required from app.company_settings order by country')
  const rules = () =>
    rows(`select s.country, t.years, t.time_zone, t.today::text from app.retention_rule as t
          join app.company_settings as s using (company_id) order by s.country`)
  const [settingsBefore, rulesBefore] = [await settings(), await rules()]
  expect(rulesBefore).toHaveLength(28)

  await migrate(database.ownerUrl, database.roles)
  expect(await settings()).toEqual(settingsBefore)
  expect(await rules()).toEqual(rulesBefore)
  expect(rulesBefore.map(({ country, years, time_zone }) => [country, years, time_zone])).toEqual(
    COUNTRY_CODES.map((country, index) => [
      country,
      index % 2 === 0 ? retentionYears(country) : Math.max(12, retentionYears(country)),
      TIME_ZONES[country],
    ]),
  )
  expect(await rows('select distinct time_zone, distance_unit, tax_mode from app.company_settings')).toEqual([
    { time_zone: null, distance_unit: 'km', tax_mode: 'rates' },
  ])
})
