import { LIMIT_UNITS, MEALS, POLICY_LEVELS, TRAVELS_BY } from '@reimbear/core'

// The JSON schemas of what the policy says of an expense, in every answer that shows one.

const text = { type: 'string' }
const whole = { type: 'integer' }
const listOf = (items: object) => ({ type: 'array', items })
const orNull = <T extends { type: string }>(schema: T) => ({ ...schema, type: [schema.type, 'null'] })
const oneOf = (values: readonly string[]) => ({ type: 'string', enum: values })
const maybe = (values: readonly string[]) => ({ type: ['string', 'null'], enum: [...values, null] })
const answer = (properties: Record<string, object>, optional: Record<string, object> = {}) => ({
  type: 'object',
  required: Object.keys(properties),
  properties: { ...properties, ...optional },
})

const unit = oneOf(['meal', 'night', ...LIMIT_UNITS])
const meal = maybe(MEALS)
const by = { ...oneOf(['city', 'country', 'everywhere']), description: 'For which place the amount was entered' }
const flight = maybe(['short', 'long'])
const level = {
  ...oneOf(POLICY_LEVELS),
  description: 'What only informs is told to the owner of a draft, and is gone once the expense is sent',
}

const part = answer({
  expenseId: text,
  name: {
    ...orNull(text),
    description: 'The merchant, or the two places of a trip. Null when the expense is no longer what was counted',
  },
  spentOn: orNull(text),
  meal,
  amount: whole,
})
const allowed = answer(
  {
    unit: { ...unit, description: 'What the amount is for' },
    meal: { ...meal, description: 'Which one, for a limit of a single meal' },
    amount: { ...whole, description: 'For one of `unit`' },
    times: { ...whole, description: 'How many nights or people there are, and else 1' },
    limit: { ...whole, description: '`amount` as many times as that' },
    by,
    country: orNull(text),
    city: orNull(text),
    isOfTeam: { type: 'boolean', description: 'Whether the team of the person has it in place of the general one' },
    counted: { ...whole, description: 'What counts against the limit, with this expense' },
  },
  {
    parts: {
      ...listOf(part),
      description:
        'For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less ' +
        'than `counted`, there are earlier ones',
    },
  },
)

/** In the answer of an expense. */
export const policy = {
  ...answer({
    currency: { ...text, description: 'That of the company, in which all these amounts are' },
    amounts: {
      ...listOf(
        answer({
          rule: oneOf(['meals', 'guests', 'hotels', 'limit']),
          level,
          category: { ...orNull(text), description: 'Of a further limit: the category that it is for' },
          missing: {
            ...listOf(oneOf(['city', 'nights', 'meal', 'people'])),
            description:
              'What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in ' +
              'the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, ' +
              'and not there, when the one that was typed leaves open whether there is a limit',
          },
          allowed: listOf(allowed),
          above: {
            ...answer({
              unit: { ...unit, description: 'Which of the limits' },
              excess: whole,
              percent: { ...orNull(whole), description: 'Of the limit. Null when that is zero' },
            }),
            type: ['object', 'null'],
          },
        }),
      ),
      description: 'One for each rule about amounts that applies',
    },
    booking: {
      ...answer({
        level,
        flight,
        asked: { ...orNull(whole), description: 'How many days before the departure the policy asks for' },
        days: { ...orNull(whole), description: 'How many it was' },
        lastDay: { ...orNull(text), description: 'The last day that was early enough' },
        late: { type: 'boolean', description: 'True only when it is certain' },
        missing: listOf(oneOf(['travels-by', 'departure', 'cities', 'booking-day'])),
      }),
      type: ['object', 'null'],
      description: 'For a flight, whether it was booked early enough',
    },
  }),
  type: ['object', 'null'],
  description:
    'What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where ' +
    'it says nothing',
}

/** In the answer of an expense: whom its owner can talk to. */
export const ask = {
  ...answer({ manager: orNull(text), administrators: listOf(text) }),
  type: ['object', 'null'],
  description: 'For the owner, when something keeps the expense from being sent: the names of those who can help',
}

/** In the detail of a finding: what was compared. The first ones are for an amount, the last ones for a flight. */
export const comparedByPolicy = {
  ...answer(
    {},
    {
      ...{ city: orNull(text), times: whole, limit: whole, counted: whole, excess: whole, percent: orNull(whole) },
      others: { ...whole, description: 'How many other expenses are in the sum' },
      ...{ from: orNull(text), to: orNull(text), distanceKm: orNull(whole) },
      ...{ bookedOn: text, departsOn: text, days: whole },
    },
  ),
  description: 'For the two kinds of the policy',
}

/** What the rule of a finding has more when it is one of the policy. */
export const ruleOfPolicy = {
  rule: text,
  ...{ unit, meal, by, country: orNull(text), isOfTeam: { type: 'boolean' } },
  ...{ flight, longFromKm: whole },
}

/** What an expense says of itself for the policy, as it is sent. Null takes it away. */
export const sentFacts = (day: { type: string }) => {
  const city = { type: ['string', 'null'], minLength: 1, maxLength: 100 }
  const cityId = {
    ...{ type: ['integer', 'null'], minimum: 1, maximum: 2_147_483_647 },
    description: 'The number of the city in the list of cities, with its name. Without it, the city was typed',
  }
  return {
    meal,
    people: { type: ['integer', 'null'], minimum: 1, maximum: 500, description: 'At the table, the owner included' },
    nights: { type: ['integer', 'null'], minimum: 1, maximum: 366 },
    ...{ city, cityId },
    travelsBy: maybe(TRAVELS_BY),
    ...{ fromCity: city, fromCityId: cityId, toCity: city, toCityId: cityId },
    bookedOn: { ...orNull(day), description: 'As somebody said it, also when it is the day of the expense' },
    departsOn: { ...orNull(day), description: 'It can be to come' },
  }
}

export const shownFacts = {
  meal,
  ...{ people: orNull(whole), nights: orNull(whole), city: orNull(text), cityId: orNull(whole) },
  travelsBy: maybe(TRAVELS_BY),
  ...{ fromCity: orNull(text), fromCityId: orNull(whole), toCity: orNull(text), toCityId: orNull(whole) },
  ...{ bookedOn: orNull(text), departsOn: orNull(text) },
  distanceKm: { ...orNull(whole), description: 'In a straight line between the two cities, as the server measured it' },
}
