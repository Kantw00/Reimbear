import { nullableUuid, uuid } from '../id-schema.ts'

// The JSON schemas of the routes of mileage. Those of bodies and queries are closed.

const closed = (properties: Record<string, object>, required: readonly string[] = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})
/** An answer that always holds each of its properties, and the others only when there is something to say. */
const answer = (properties: Record<string, object>, others: Record<string, object> = {}) => ({
  type: 'object',
  required: Object.keys(properties),
  properties: { ...properties, ...others },
})
const list = (items: object) => ({ type: 'array', items })
const orNull = <T extends { type: string }>(schema: T) => ({ ...schema, type: [schema.type, 'null'] })

// PostgreSQL knows no year 0.
const day = { type: 'string', format: 'date', pattern: '^[12]' }
const text = { type: 'string' }
const integer = { type: 'integer' }
const flag = { type: 'boolean' }
const name = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const vehicleKind = { type: 'string', enum: ['car', 'motorcycle', 'moped', 'bicycle'] }
const source = { type: 'string', enum: ['country', 'company'] }
/** From a hundred metres to half of the way around the earth: anything else is a mistake of the unit. */
const metres = { type: 'integer', minimum: 100, maximum: 20_000_000 }
/** From a tenth of a mile, as far as the same. */
const hundredthsOfMile = {
  type: 'integer',
  minimum: 10,
  maximum: 1_242_700,
  description:
    'A distance as it was typed in miles, in the place of `metres`. One of the two is needed, and never both',
}
export const shownHundredths = {
  ...integer,
  description: 'Only of a distance in miles: as it was written down. The `metres` beside it are rounded',
}

export const idParams = { type: 'object', required: ['id'], properties: { id: uuid } }
export const expenseParams = { type: 'object', required: ['expenseId'], properties: { expenseId: uuid } }
export const yearParams = {
  type: 'object',
  required: ['year'],
  properties: { year: { type: 'integer', minimum: 2000, maximum: 2100 } },
}

const vehicleFields = {
  name: name(100),
  registration: name(20),
  optionId: orNull(name(100)),
  electric: flag,
}
export const newVehicle = closed({ id: uuid, kind: vehicleKind, ...vehicleFields }, [
  'id',
  'kind',
  'name',
  'registration',
])
export const vehicleChanges = closed({ ...vehicleFields, archived: flag }, [])
export const vehicle = answer({
  id: uuid,
  name: text,
  registration: text,
  kind: vehicleKind,
  optionId: orNull(text),
  electric: flag,
  archived: flag,
})
export const vehicles = answer({ vehicles: list(vehicle) })

const paid = {
  currency: text,
  /** Null for the company's own rate. False where the fuel is owed on top. */
  includesFuel: orNull(flag),
  roundsUpKilometre: flag,
}
const band = answer({ upToKm: orNull(integer), perKm: text, plus: text })
const byKilometre = [
  answer({ kind: { type: 'string', const: 'rate' }, perKm: text, ...paid }),
  answer({ kind: { type: 'string', const: 'scale' }, bands: list(band), ...paid }),
]
/** Only a company itself sets a rate by the mile. */
const rule = { oneOf: [...byKilometre, answer({ kind: { type: 'string', const: 'rate' }, perMile: text, ...paid })] }

const optionFields = {
  id: orNull(text),
  vehicle: vehicleKind,
  variant: orNull(text),
  system: orNull(text),
  purpose: { type: 'string', enum: ['any', 'reduced'] },
  source,
  rule,
  limits: answer({ yearlyKm: orNull(integer), monthlyAmount: orNull(integer) }),
  knownUntil: orNull(text),
}
const option = answer(optionFields)
const officialOption = answer({ ...optionFields, rule: { oneOf: byKilometre } })

export const dayQuery = closed({ day })
export const options = answer({
  options: list(option),
  source: { type: ['string', 'null'], enum: ['country', 'company', null] },
  checked: flag,
})

export const estimateBody = closed(
  {
    expenseId: {
      ...uuid,
      description: 'The stored trip that is being changed: it keeps its vehicle and its place in the year',
    },
    vehicleId: uuid,
    spentOn: day,
    metres,
    hundredthsOfMile,
  },
  ['vehicleId', 'spentOn'],
)
export const estimate = answer({
  amount: { ...integer, description: 'It can be less than zero, when the other trips of the year were paid too much' },
  currency: text,
  rule,
  metresBefore: integer,
  year: {
    ...orNull(answer({ metres: integer, scale: integer, paid: integer, alone: integer })),
    description:
      'Null when the trip is paid what the scale gives at its place. Otherwise a trip of the year was taken back or ' +
      'changed, and this one sets the year right: it is paid `scale`, which is what all the `metres` of the year are ' +
      'worth, less the `paid` of the other trips, and not `alone`',
  },
})

/** What a trip says of the way that its distance comes from. */
const measuredInput = {
  ...closed({ wayId: uuid, bothWays: { ...flag, description: 'Whether the way counts twice, there and back' } }),
  type: ['object', 'null'],
  description:
    'The measured way that the distance comes from, with `from` and `to` as it has them. The distance may differ from ' +
    'it, and whoever approves is then told both. Null, or left out of a new trip, when nobody measured it. Left out of ' +
    'a change, it stays until a place or the kind of the vehicle changes',
}
export const measured = {
  ...answer({
    wayId: uuid,
    bothWays: flag,
    metres: { ...integer, description: 'What was measured, there and back when it counts twice' },
    provider: text,
    measuredAt: { type: 'string', format: 'date-time' },
  }),
  type: ['object', 'null'],
}

const tripFields = {
  spentOn: day,
  vehicleId: uuid,
  from: name(200),
  to: name(200),
  metres,
  hundredthsOfMile,
  roundTrip: flag,
  measured: measuredInput,
  note: orNull(name(500)),
  categoryId: nullableUuid,
  projectId: nullableUuid,
  reportId: nullableUuid,
}
export const newTrip = closed({ id: uuid, ...tripFields }, ['id', 'spentOn', 'vehicleId', 'from', 'to'])
export const tripChanges = closed({ version: { type: 'integer', minimum: 1 }, ...tripFields }, ['version'])
export const trip = answer(
  {
    id: uuid,
    version: integer,
    kind: { type: 'string', const: 'mileage' },
    reportId: nullableUuid,
    spentOn: text,
    vehicleId: uuid,
    from: text,
    to: text,
    /** The whole way, there and back for a round trip. */
    metres: integer,
    measured,
    note: orNull(text),
    categoryId: nullableUuid,
    projectId: nullableUuid,
    country: text,
    amount: integer,
    currency: text,
    currencyDigits: integer,
    companyAmount: integer,
    rate: orNull(text),
    rateSource: orNull(text),
    rateDay: orNull(text),
    datePrinted: orNull(text),
    missing: list(text),
    findings: list(
      answer({
        kind: text,
        level: { type: 'string', enum: ['warn', 'block'] },
        otherExpenseId: nullableUuid,
        explanation: orNull(text),
      }),
    ),
  },
  { hundredthsOfMile: shownHundredths },
)

/** Up to four digits on each side of the point, and not zero. */
const price = { type: 'string', pattern: '^(?=.*[1-9])[0-9]{1,4}(\\.[0-9]{1,4})?$' }
const rateFields = {
  vehicleKind,
  fromDay: day,
  perKm: { ...orNull(price), description: 'What a kilometre pays. Null goes back to the official rate' },
  perMile: { ...orNull(price), description: 'What a mile pays, in the place of `perKm`' },
}
const seenRate = {
  ...orNull(price),
  description:
    'The rate of that day as the person saw it, null for the official one. When another one counts by now, the answer is ' +
    '409 `CHANGED_MEANWHILE`',
}
const SEEN_BY_MILE = { description: 'The same, in the place of `expectedPerKm`, when that rate was one by the mile' }
export const rateBody = closed(
  { ...rateFields, expectedPerKm: seenRate, expectedPerMile: { ...price, ...SEEN_BY_MILE } },
  ['vehicleKind', 'fromDay'],
)
/** The official rate has a word here: a query holds no null. */
const seenBefore = {
  type: 'string',
  pattern: '^(official|[0-9]{1,4}(\\.[0-9]{1,4})?)$',
  description: 'The same as for a change, with `official` for the official rate',
}
export const removalQuery = closed({ expectedPerKm: seenBefore, expectedPerMile: { ...price, ...SEEN_BY_MILE } }, [])
const rateValues = {
  id: uuid,
  vehicleKind,
  fromDay: text,
  perKm: { ...orNull(text), description: 'Null without `perMile`: the company goes back to the official rate' },
}
const byMile = { perMile: { ...text, description: 'Only of a rate by the mile, whose `perKm` is null' } }
export const rate = answer(rateValues, byMile)
const person = answer({ id: uuid, name: text })
const otherUnit = { type: 'string', enum: ['mile'], description: 'Only of an amount that is by the mile' }
export const rates = answer({
  rates: list(answer({ ...rateValues, setBy: person, setAt: text }, byMile)),
  /** Every decision, from the latest: what counted on its first day before it, and what counts since. */
  changes: list(
    answer(
      { id: uuid, vehicleKind, fromDay: text, before: orNull(text), after: orNull(text), by: person, at: text },
      { beforeUnit: otherUnit, afterUnit: otherUnit },
    ),
  ),
  country: answer({ options: list(officialOption), checked: flag }),
})

export const yearTable = answer({
  year: integer,
  currency: text,
  vehicles: list(
    answer({
      userId: uuid,
      person: text,
      vehicleId: uuid,
      name: text,
      registration: text,
      kind: vehicleKind,
      metres: integer,
      paid: integer,
      scale: integer,
      difference: integer,
    }),
  ),
})
