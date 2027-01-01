import { LIMIT_UNITS, POLICY_LEVELS, TRAIN_CLASSES, TRAVEL_CLASSES } from '@reimbear/core'
import { refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { amount, answer, closed, day, flag, listOf, MAX_AMOUNT, nullable, text } from '../settings/schemas.ts'
import { MOST_PLACES } from './places.ts'
import { NEVER_PAID_LENGTH } from './sheet.ts'
import { MEAL_SUBJECTS } from './stored.ts'

// The JSON schemas of the routes of the policy.

const oneOf = (values: readonly string[]) => ({ type: 'string', enum: values })
const maybe = (values: readonly string[]) => nullable({ type: 'string', enum: [...values, null] })
/** Those of a rule. They are not those of a finding, which knows only the last two. */
const level = { ...maybe(POLICY_LEVELS), description: 'Null when the rule is off' }
const onlyInforms = { ...maybe(['inform']), description: 'It is only read. Null when the rule is off' }
const neverBlocks = {
  ...maybe(['inform', 'warn']),
  description: 'It never blocks: the ticket is bought. Null when the rule is off',
}
const country = { type: 'string', pattern: '^[A-Z]{2}$' }
const cityName = { type: 'string', minLength: 1, maxLength: 100 }
const cityId = {
  ...nullable({ type: 'integer', minimum: 1, maximum: 2_147_483_647 }),
  description: 'The number of the city in the list of cities. Null for one that was typed',
}
const days = { type: 'integer', minimum: 1, maximum: 366 }
const travelClass = oneOf(TRAVEL_CLASSES)

/** One that is checked later, so that a refusal can say which of many is wrong. */
const namedAmount = {
  type: 'number',
  description: `A whole number from 0 to ${MAX_AMOUNT}. Any other is refused with 422 and its place or its rule`,
}
const mealsWith = (amount: object) => ({
  ...{ breakfast: nullable(amount), lunch: nullable(amount), dinner: nullable(amount), day: nullable(amount) },
})
const flight = { level: neverBlocks, days: nullable(days), travelClass: maybe(TRAVEL_CLASSES) }

/**
 * The sheet as it is written and read. `object` makes an object that is closed, or one of an answer. `limitAmount` is
 * that of a further limit, which a request can leave empty only to be told which one it is.
 */
function sheetProperties(
  object: (properties: Record<string, object>) => object,
  amount: { type: string; description?: string },
  limitAmount: object = amount,
): Record<string, object> {
  return {
    meals: object({
      level,
      amounts: {
        ...listOf(object({ country: nullable(country), ...mealsWith(amount) })),
        maxItems: 300,
        description:
          'For one person. The line without a country is for everywhere, and counts where a country has no amount. ' +
          'A country whose four amounts are null is not kept',
      },
    }),
    guests: object({ level, amount: { ...nullable(amount), description: 'For each person at the table' } }),
    hotels: object({ level }),
    hotelBooking: object({ level: onlyInforms, days: nullable(days) }),
    shortFlight: object(flight),
    longFlight: object(flight),
    longFlightFromKm: {
      type: 'integer',
      minimum: 1,
      maximum: 20_100,
      description: 'A flight is long above this distance in a straight line. Within Europe it never is',
    },
    city: { ...nullable(object({ country, city: cityName, cityId })), description: 'Where the company is' },
    train: object({ level: onlyInforms, travelClass: maybe(TRAIN_CLASSES) }),
    limits: {
      ...listOf(object({ categoryId: uuid, unit: oneOf(LIMIT_UNITS), amount: limitAmount, level })),
      maxItems: 500,
    },
    receipt: object({ level, above: nullable(amount) }),
    delay: object({ level, days: nullable(days) }),
    duplicate: object({ level }),
    neverPaid: { ...listOf({ type: 'string', maxLength: NEVER_PAID_LENGTH }), maxItems: 50 },
    words: nullable({ type: 'string', maxLength: 5_000 }),
  }
}

const version = {
  type: 'integer',
  minimum: 0,
  description:
    'The one that was read with the sheet. When it is not the current one, somebody changed the policy or one of its ' +
    'rules meanwhile. It can be above zero before there is a policy',
}
const neededAmount = {
  ...nullable(namedAmount),
  description:
    `A whole number from 0 to ${MAX_AMOUNT}, also when the limit is off. Null and any other number are refused with ` +
    '422 and the category. Leave out a limit that has no amount yet',
}
const sheetBody = sheetProperties(
  (properties) => closed(properties, Object.keys(properties)),
  namedAmount,
  neededAmount,
)
export const newSheet = closed({ version, ...sheetBody }, ['version', ...Object.keys(sheetBody)])

export const exception = answer({
  id: text,
  teamId: text,
  subject: oneOf([...MEAL_SUBJECTS, 'guests', 'night', 'limit', 'short-flight', 'long-flight']),
  country: nullable(text),
  city: nullable(text),
  cityId: nullable({ type: 'integer' }),
  categoryId: nullable(text),
  unit: maybe(LIMIT_UNITS),
  amount: nullable({ type: 'integer' }),
  travelClass: maybe(TRAVEL_CLASSES),
})
const teamExceptions = answer({ id: text, name: text, exceptions: listOf(exception) })

export const policyAnswer = answer(
  {
    isSet: { ...flag, description: 'Whether the company has a policy. Without one, some rules can be in force' },
    changedOn: { ...nullable(day), description: 'The day of the last change' },
    currency: { ...text, description: 'That of the company. Every amount is in its smallest unit' },
    rules: {
      ...answer(sheetProperties((properties) => answer(properties), amount)),
      description: 'What counts for everybody. Whoever may not change it does not see what a rule that is off says',
    },
    nights: {
      ...answer({ elsewhere: nullable({ type: 'integer' }), places: { type: 'integer' } }),
      description: 'The amount for a night everywhere else, and how many places have one of their own',
    },
    categories: listOf(answer({ id: text, name: text, archived: flag })),
    team: { ...nullable(teamExceptions), description: 'What the team of the person has in place of the rules' },
  },
  {
    version: { ...version, description: 'For whoever may change the policy' },
    teams: { ...listOf(teamExceptions), description: 'The same of every team, for whoever may change the policy' },
  },
)

const place = { country: nullable(country), city: nullable(cityName), cityId, amount }
const placeProperties = {
  country: nullable(text),
  city: nullable(text),
  cityId: nullable({ type: 'integer' }),
  amount: { type: 'integer' },
}
export const placeAnswer = answer({ id: text, ...placeProperties })
export const places = answer({ currency: text, places: listOf(placeAnswer) })
export const newPlace = closed({ id: uuid, ...place }, ['id', ...Object.keys(place)])
export const placeChange = closed({ amount, expectedAmount: amount }, ['amount'])
export const seenPlace = closed({ expectedAmount: amount })
/** A line of a list, of which a refusal names what is wrong. */
const listedPlace = {
  country: { ...nullable(text), description: 'Its code of two letters. Null for everywhere else' },
  city: nullable(text),
  cityId,
  amount: namedAmount,
}
export const placeList = closed(
  {
    mode: {
      ...oneOf(['add', 'replace']),
      description: 'What happens to a place that is there already: it keeps its amount, or gets that of the list',
    },
    places: { ...listOf(closed(listedPlace, Object.keys(listedPlace))), minItems: 1, maxItems: MOST_PLACES },
  },
  ['mode', 'places'],
)
const count = (description: string) => ({ type: 'integer', description })
export const listOutcome = answer({
  added: count('How many are new'),
  changed: count('How many have another amount now'),
  unchanged: count('How many are as before'),
})

/** What each kind of exception needs, and nothing that it does not know. */
const exceptionFor = (subjects: readonly string[], required: Record<string, object>, optional = {}) => {
  const properties = { id: uuid, teamId: uuid, subject: oneOf(subjects), ...required }
  return closed({ ...properties, ...optional }, Object.keys(properties))
}
export const newException = {
  oneOf: [
    exceptionFor(MEAL_SUBJECTS, { amount }, { country: nullable(country) }),
    exceptionFor(['guests'], { amount }),
    exceptionFor(['night'], { ...place }),
    exceptionFor(['limit'], { categoryId: uuid, unit: oneOf(LIMIT_UNITS), amount }),
    exceptionFor(['short-flight', 'long-flight'], { travelClass }),
  ],
}
export const exceptionChange = {
  ...closed({ amount, travelClass, expectedAmount: amount, expectedClass: travelClass }),
  minProperties: 1,
}
export const seenException = closed({ expectedAmount: amount, expectedClass: travelClass })

/** A refusal that says in `what` which of the values that were sent are meant. */
export const namedRefusal = (...codes: string[]): object => {
  const { properties, ...rest } = refusal(...codes) as { properties: object }
  const what = {
    ...listOf(text),
    description: 'Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere`',
  }
  return { ...rest, properties: { ...properties, what } }
}
