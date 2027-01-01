import type { Role } from '@reimbear/core'
import { json, mockApi } from '../../../../test/api-mock.ts'
import type { Example, HotelPlace, Policy, Rules } from '../PolicySettings/policyTypes.ts'
import type {
  AccountingSettings,
  Category,
  ListedRate,
  MileageRates,
  Project,
  SpendingRule,
  VatRates,
} from './types.ts'

// For the tests: a company whose settings the pages read and change, as the API does.

export const ACME = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const ADA = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada', email: 'ada@acme.test', locale: 'en' }

/** An id that says what it is for, such as `idOf(2)`. */
export const idOf = (number: number) => `6f1a4b52-0c1e-4d3a-9a55-${String(number).padStart(12, '0')}`

const category = (number: number, name: string, changes: Partial<Category> = {}): Category => ({
  id: idOf(number),
  name,
  kind: null,
  needsAttendees: false,
  position: number,
  archived: false,
  account: `582${number}`,
  accountName: name,
  vatAccount: '1171',
  vatAccountName: 'Input VAT',
  vatRecoveryPercent: 100,
  ...changes,
})

export type Company = {
  categories: Category[]
  rules: SpendingRule[]
  projects: Project[]
  settings: AccountingSettings
  vatRates: VatRates
  mileage: MileageRates
  policy: Policy
  places: HotelPlace[]
}

const everywhere = { country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 }

/** What a company says in its policy, in Swiss francs. */
const RULES: Rules = {
  meals: {
    level: 'warn',
    amounts: [everywhere, { country: 'PT', breakfast: 1_000, lunch: 2_000, dinner: 3_500, day: null }],
  },
  guests: { level: 'warn', amount: 8_000 },
  hotels: { level: 'warn' },
  hotelBooking: { level: null, days: null },
  shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
  longFlight: { level: 'inform', days: 30, travelClass: 'premium-economy' },
  longFlightFromKm: 3_500,
  city: { country: 'CH', city: 'Geneva', cityId: 2660646 },
  train: { level: 'inform', travelClass: 'second' },
  limits: [{ categoryId: idOf(1), unit: 'expense', amount: 3_000, level: 'warn' }],
  receipt: { level: 'warn', above: 2_000 },
  delay: { level: 'warn', days: 60 },
  duplicate: { level: 'block' },
  neverPaid: ['Fines', 'The minibar'],
  words: 'Take the train when it needs less than four hours.',
}

/** Without a policy, only the rules for every expense are in force. */
export const NO_RULES: Rules = {
  ...RULES,
  meals: { level: null, amounts: [{ country: null, breakfast: null, lunch: null, dinner: null, day: null }] },
  guests: { level: null, amount: null },
  hotels: { level: null },
  shortFlight: { level: null, days: null, travelClass: null },
  longFlight: { level: null, days: null, travelClass: null },
  train: { level: null, travelClass: null },
  ...{ city: null, neverPaid: [], words: null },
}

const SOURCE = {
  ...{ publisher: 'Schweizerische Steuerkonferenz', title: 'Mustervorlagen Spesenreglemente', reference: null },
  ...{ date: '2024-02-01', validFrom: '2027-01-01', url: 'https://tax.example/model' },
}
export const EXAMPLE: Example = {
  currency: 'CHF',
  rules: RULES,
  nights: { elsewhere: 18_000 },
  meals: { country: 'CH', isConverted: false, source: SOURCE, splitBy: null },
  nightsFrom: { ...SOURCE, publisher: 'Bundesministerium der Finanzen', url: 'https://tax.example/nights' },
}

const NOTHING = {
  country: null,
  city: null,
  cityId: null,
  categoryId: null,
  unit: null,
  amount: null,
  travelClass: null,
}
/** The team of the policy, and what it has in place of two rules. */
export const MANAGEMENT = {
  id: idOf(41),
  name: 'Management',
  exceptions: [
    {
      ...{ ...NOTHING, id: idOf(42), teamId: idOf(41), subject: 'night' as const, amount: 38_000 },
      ...{ country: 'US', city: 'New York', cityId: 5128581 },
    },
    {
      ...{ ...NOTHING, id: idOf(43), teamId: idOf(41), subject: 'long-flight' as const },
      travelClass: 'business' as const,
    },
  ],
}

export const placeOf = (number: number, place: Partial<HotelPlace>): HotelPlace => ({
  ...{ id: idOf(number), country: 'CH', city: null, cityId: null, amount: 20_000 },
  ...place,
})

export function acme(): Company {
  return {
    categories: [category(1, 'Meals', { kind: 'meal' }), category(2, 'Hotels', { kind: 'hotel' })],
    rules: [
      {
        id: idOf(11),
        kind: 'receipt-required',
        categoryId: null,
        amount: 2000,
        currency: 'CHF',
        days: null,
        level: 'warn',
      },
      { id: idOf(12), kind: 'max-delay', categoryId: null, amount: null, currency: 'CHF', days: 60, level: 'warn' },
      { id: idOf(13), kind: 'duplicate', categoryId: null, amount: null, currency: 'CHF', days: null, level: 'block' },
      { id: idOf(14), kind: 'limit', categoryId: idOf(1), amount: 3000, currency: 'CHF', days: null, level: 'warn' },
    ],
    projects: [
      { id: idOf(21), name: 'Nordwind', code: 'NW-26', archived: false },
      { id: idOf(22), name: 'Milan launch', code: null, archived: true },
    ],
    settings: {
      country: 'CH',
      currency: 'CHF',
      timeZone: 'Europe/Zurich',
      distanceUnit: 'km',
      taxMode: 'rates',
      vatRegistered: true,
      retentionYears: 10,
      secondApprovalAbove: null,
      secondApproverId: null,
      countryRules: {
        checked: false,
        retentionYears: 10,
        sources: [
          { topic: 'vat', url: 'https://tax.example/vat', readOn: '2026-12-26', confirmed: true },
          { topic: 'mileage', url: 'https://tax.example/mileage', readOn: '2026-12-26', confirmed: true },
          { topic: 'retention', url: 'https://law.example/books', readOn: '2026-12-26', confirmed: false },
        ],
      },
      employeesAccount: '2210',
      employeesAccountName: 'Owed to employees',
      journal: 'EXP',
      journalName: 'Expenses',
      exportFormat: null,
      siren: null,
    },
    policy: {
      ...{ isSet: true, changedOn: '2026-12-01', currency: 'CHF', version: 4, rules: RULES },
      ...{
        nights: { elsewhere: 18_000, places: 3 },
        team: null,
        teams: [MANAGEMENT, { id: idOf(44), name: 'Sales', exceptions: [] }],
      },
      ...{ from: 'Geneva', distanceUnit: 'km', ask: null },
      categories: [{ id: idOf(1), name: 'Meals', archived: false }],
    },
    places: [
      placeOf(50, { country: null, amount: 18_000 }),
      placeOf(51, { city: 'Zurich', cityId: 2657896, amount: 22_000 }),
      placeOf(52, { country: 'PT', amount: 16_000 }),
      placeOf(53, { country: 'US', city: 'New York', cityId: 5128581, amount: 32_000 }),
    ],
    vatRates: { country: { standard: 810, reduced: [380, 260] }, own: [], ownOnOtherDays: [] },
    mileage: {
      rates: [],
      changes: [],
      country: {
        checked: false,
        options: [
          {
            id: 'car',
            vehicle: 'car',
            variant: null,
            system: null,
            purpose: 'any',
            source: 'country',
            rule: { kind: 'rate', perKm: '0.75', currency: 'CHF', includesFuel: true, roundsUpKilometre: false },
            limits: { yearlyKm: null, monthlyAmount: null },
            knownUntil: null,
          },
        ],
      },
    },
  }
}

export const ownRate = (number: number, changes: Partial<ListedRate>): ListedRate => ({
  id: idOf(number),
  vehicleKind: 'car',
  fromDay: '2026-02-01',
  perKm: '0.45',
  setBy: { id: ADA.id, name: 'Jonas Weber' },
  setAt: '2026-01-28T09:00:00.000Z',
  ...changes,
})

type Answers = Parameters<typeof mockApi>[0]

/**
 * Signs a person in with these roles, in a company that keeps the changes sent to it. `answers` take the place of those
 * of the company, for a refusal.
 */
export function signInTo(company: Company, roles: Role[], answers: Answers = {}) {
  const seesAccounts = roles.includes('accountant') || roles.includes('admin')
  const { employeesAccount: _1, employeesAccountName: _2, journal: _3, journalName: _4, ...open } = company.settings
  const all: Answers = {
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: ADA, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () => json({ companies: [{ id: ACME, name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/categories': () => json({ categories: company.categories }),
    'GET /api/rules': () => json({ rules: company.rules }),
    'GET /api/policy': () => json(company.policy),
    'GET /api/policy/example': () => json(EXAMPLE),
    'GET /api/policy/places': () => json({ currency: company.policy.currency, places: company.places }),
    'GET /api/setting-changes': () => json({ changes: [], next: null }),
    'PUT /api/policy': (body) => {
      const { version, ...rules } = body as Rules & { version: number }
      company.policy = { ...company.policy, isSet: true, changedOn: '2027-01-04', version: version + 1, rules }
      return json(company.policy)
    },
    'POST /api/policy/places': (body) => {
      const place = body as HotelPlace
      company.places.push(place)
      if (place.country === null) company.policy.nights.elsewhere = place.amount
      return json({ id: place.id }, 201)
    },
    'PUT /api/policy/places': (body) => {
      const { places } = body as { places: HotelPlace[] }
      for (const { country, amount } of places) if (country === null) company.policy.nights.elsewhere = amount
      return json({ added: places.length, changed: 0, unchanged: 0 })
    },
    'GET /api/projects': () => json({ projects: company.projects }),
    'GET /api/accounting-settings': () => json(seesAccounts ? company.settings : open),
    'GET /api/vat-rates': () => json(company.vatRates),
    'GET /api/mileage/rates': () => json(company.mileage),
    'PATCH /api/accounting-settings': (body) => json(Object.assign(company.settings, body)),
    'POST /api/categories': (body) => {
      const { id, name, ...rest } = body as Category
      company.categories.push(
        category(0, name, { id, account: null, accountName: null, vatAccount: null, vatAccountName: null, ...rest }),
      )
      return json({ id }, 201)
    },
    'POST /api/projects': (body) => {
      const { id, name, code = null } = body as Project
      company.projects.push({ id, name, code, archived: false })
      return json({ id }, 201)
    },
    'POST /api/rules': (body) => {
      const sent = body as SpendingRule
      company.rules.push({ ...{ categoryId: null, amount: null, days: null }, ...sent, currency: 'CHF' })
      return json({ id: sent.id }, 201)
    },
    'POST /api/vat-rates': (body) => {
      const sent = body as VatRates['own'][number]
      company.vatRates.ownOnOtherDays.push({ ...sent, until: sent.until ?? null })
      return json({ id: sent.id }, 201)
    },
    'PUT /api/mileage/rates': (body) => {
      const { rates, changes } = company.mileage
      const rate = ownRate(90 + changes.length, { perKm: null, ...withoutSeen(body as object), setBy: ADA })
      const { id, vehicleKind, fromDay, perKm, perMile, setBy: by, setAt: at } = rate
      const after = perMile ?? perKm
      const same = rates.findIndex((one) => one.vehicleKind === vehicleKind && one.fromDay === fromDay)
      const [replaced] = same < 0 ? [] : rates.splice(same, 1)
      rates.push(rate)
      const change = { id, vehicleKind, fromDay, before: replaced?.perKm ?? null, after, by, at }
      changes.unshift(perMile === undefined ? change : { ...change, afterUnit: 'mile' })
      return json(rate)
    },
  }
  for (const { id } of company.categories) all[`PATCH /api/categories/${id}`] = changes(company.categories, id)
  for (const { id } of company.places) all[`PATCH /api/policy/places/${id}`] = changes(company.places, id)
  for (const { id } of company.projects) all[`PATCH /api/projects/${id}`] = changes(company.projects, id)
  for (const { id } of company.rules) {
    all[`PATCH /api/rules/${id}`] = changes(company.rules, id)
    all[`DELETE /api/rules/${id}`] = removal(company.rules, id)
  }
  for (const { id } of company.vatRates.own) all[`DELETE /api/vat-rates/${id}`] = removal(company.vatRates.own, id)
  for (const { id } of company.mileage.rates) {
    all[`DELETE /api/mileage/rates/${id}`] = removal(company.mileage.rates, id)
  }
  const { calls } = mockApi({ ...all, ...answers })
  return {
    company,
    /** What was sent to change something, in its order. */
    sent: () => calls.filter(({ key }) => !key.startsWith('GET')).map(({ key, body }) => ({ key, body })),
  }
}

/** What a change writes: what the person expected to find is only compared. */
const withoutSeen = (body: object) =>
  Object.fromEntries(Object.entries(body).filter(([name]) => !name.startsWith('expected')))

const changes =
  <Row extends { id: string }>(rows: Row[], id: string) =>
  (body: unknown) =>
    json(Object.assign(rows.find((row) => row.id === id) ?? {}, withoutSeen(body as object)))

const removal =
  <Row extends { id: string }>(rows: Row[], id: string) =>
  () => {
    rows.splice(
      rows.findIndex((row) => row.id === id),
      1,
    )
    return new Response(null, { status: 204 })
  }
