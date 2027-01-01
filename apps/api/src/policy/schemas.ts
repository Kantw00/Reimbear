import { DISTANCE_UNITS, LIMIT_UNITS, POLICY_LEVELS, TRAIN_CLASSES, TRAVEL_CLASSES } from '@reimbear/core'
import { LANGUAGES } from '@reimbear/places'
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

const language = { ...oneOf(LANGUAGES), description: 'That of the names. Without it, the one of the account' }
export const policyQuery = closed({ language })
const ask = {
  ...nullable(answer({ manager: nullable(text), administrators: listOf(text) })),
  description: 'The names of those who can help where a rule blocks. Null when none does',
}
const from = { ...nullable(text), description: 'The city of the company, in the language of the person' }
const distanceUnit = { ...oneOf(DISTANCE_UNITS), description: 'In which the company writes distances' }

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
    ...{ from, distanceUnit, ask },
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

const namedPlace = {
  country: { ...text, description: 'Its code of two letters' },
  countryName: text,
  city: { ...nullable(text), description: 'Null for a whole country' },
  cityId: { ...nullable({ type: 'integer' }), description: 'Null for a country, and for a town that is in no list' },
  region: { ...nullable(text), description: 'In English, where the country has another city of that name' },
}
export const placesQuery = closed({ q: { type: 'string', maxLength: 100 }, language })
export const foundPlaces = answer({
  currency: text,
  places: listOf(
    answer({
      ...namedPlace,
      night: {
        ...nullable({ type: 'integer' }),
        description: 'What a night may cost there. Null when nothing says it',
      },
    }),
  ),
  elsewhere: {
    ...nullable({ type: 'integer' }),
    description: 'The same for every place that the policy does not name',
  },
})

export const tripQuery = closed({
  city: { type: 'integer', minimum: 1, maximum: 2_147_483_647, description: 'Its number. Without a country' },
  country,
  town: { ...cityName, description: 'One that the policy names and that has no number. With its country' },
  leavesOn: day,
  language,
})

const by = ['city', 'country', 'everywhere']
const isOfTeam = { ...flag, description: 'Whether it is that of the team, in place of the one for everybody' }
const counted = { ...nullable(answer({ amount: { type: 'integer' }, by: oneOf(by), isOfTeam })) }
const inForce = oneOf(POLICY_LEVELS)
const nullableDays = nullable({ type: 'integer' })
export const trip = answer({
  isSet: { ...flag, description: 'Whether the company has a policy' },
  currency: { ...text, description: 'That of the company. Every amount is in its smallest unit' },
  place: {
    ...nullable(answer({ ...namedPlace, distanceKm: nullable({ type: 'integer' }) })),
    description: 'Null for everywhere else. The distance is a straight line from the city of the company',
  },
  ...{ from, distanceUnit },
  team: { ...nullable(text), description: 'The name of the team of the person' },
  isHome: { ...flag, description: 'Whether it is the city of the company' },
  night: {
    ...nullable(
      answer({
        level: inForce,
        amount: { ...nullable({ type: 'integer' }), description: 'Null when the place has none' },
        by: maybe(by),
        isOfTeam,
        about: {
          ...nullable(
            answer({
              amount: { type: 'integer' },
              currency: text,
              rate: text,
              day,
              source: oneOf(['ecb', 'ec-monthly']),
            }),
          ),
          description: 'About the same in the money of the place, by the last official rate',
        },
      }),
    ),
    description: 'A night in a hotel',
  },
  hotelDays: { ...nullableDays, description: 'How many days before the first night to book the hotel' },
  train: { ...nullable(answer({ travelClass: maybe(TRAIN_CLASSES) })), description: 'For a trip within the country' },
  flights: {
    ...listOf(
      answer({
        length: oneOf(['short', 'long']),
        level: oneOf(['inform', 'warn']),
        days: { ...nullableDays, description: 'How many days before the departure to book' },
        travelClass: maybe(TRAVEL_CLASSES),
        isOfTeam,
        lastDay: { ...nullable(day), description: 'The last day to book, for the departure that was asked for' },
        hasPassed: nullable(flag),
      }),
    ),
    description: 'Both the short and the long one when nobody knows how far it is',
  },
  meals: {
    ...nullable(answer({ level: inForce, ...Object.fromEntries(MEAL_SUBJECTS.map((each) => [each, counted])) })),
    description: 'For one person',
  },
  ask,
})
