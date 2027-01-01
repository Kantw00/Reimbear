import { isCountryCode } from '@reimbear/core'
import { type AmountSource, countryRow, OFFICIAL_NIGHTS_SOURCE } from './official-nights.ts'
import { mainCountryOf } from './territories.ts'

/** Amounts for the meals of one person, in the smallest unit of the currency. */
export type ExampleMeals = {
  currency: 'CHF' | 'EUR'
  breakfast: number
  lunch: number
  dinner: number
  day: number
  /** The country whose amounts these are. The letter has no row for some countries, and says which one counts then. */
  country: string
  source: AmountSource
  /** The law by which a day was split into its meals, or null where the source has an amount for each meal. */
  splitBy: AmountSource | null
}

const SWISS_MODEL: AmountSource = {
  publisher: 'Schweizerische Steuerkonferenz',
  title: 'Mustervorlagen Spesenreglemente für Unternehmen und für Non-Profit-Organisationen',
  reference: null,
  date: '2024-02-01',
  // As updated on that day. The regulation itself has counted since 1 May 2024.
  validFrom: '2027-01-01',
  url: 'https://www.estv.admin.ch/dam/de/sd-web/AVMEjJmvl5AD/dbst-form-lohna-spesenreglement-2026-de.pdf',
}

/** Its amount for a day in Germany stands in sentence 3, and how a day is split in sentence 8. */
const GERMAN_LAW: AmountSource = {
  publisher: 'Bundesrepublik Deutschland',
  title: 'Einkommensteuergesetz',
  reference: '§ 9 Absatz 4a EStG',
  // The day on which it was read: the page shows the law as it is in force, and does not say since when.
  date: '2026-12-31',
  validFrom: null,
  url: 'https://www.gesetze-im-internet.de/estg/__9.html',
}

/** In percent of a whole day: what the law takes off for a meal that somebody else paid. */
const SHARES = { breakfast: 20, lunch: 40, dinner: 40 }
/** The guide values for the actual costs of a meal, in section 3 of the model. It has none for a day: this is their sum. */
const SWISS = { breakfast: 1_500, lunch: 3_500, dinner: 4_000, day: 9_000 }
const GERMAN_DAY = 2_800

/** Every amount for a day is in whole euros, so that a fifth of its cents is whole too. */
const splitDay = (day: number) => ({
  breakfast: (day / 100) * SHARES.breakfast,
  lunch: (day / 100) * SHARES.lunch,
  dinner: (day / 100) * SHARES.dinner,
  day,
})

/**
 * Amounts for meals from which a policy can start: in Switzerland those of the model of its tax authorities, and
 * everywhere else those of the German tax law, which are allowances and no prices. A territory without a row has the
 * amounts of the country that it belongs to, and any other country without one those of Luxembourg, as the letter says.
 */
export function exampleMeals(country: string): ExampleMeals {
  // Kosovo is a country here, and has no code in the standard.
  if (!isCountryCode(country) && country !== 'XK')
    throw new RangeError(`${JSON.stringify(country)} is not the code of a country`)
  if (country === 'CH') return { currency: 'CHF', ...SWISS, country, source: SWISS_MODEL, splitBy: null }
  if (country === 'DE') {
    return { currency: 'EUR', ...splitDay(GERMAN_DAY), country, source: GERMAN_LAW, splitBy: GERMAN_LAW }
  }
  for (const one of [country, mainCountryOf(country), 'LU']) {
    const row = countryRow(one)
    if (row) {
      const from = { country: row.country, source: OFFICIAL_NIGHTS_SOURCE, splitBy: GERMAN_LAW }
      return { currency: 'EUR', ...splitDay(row.day), ...from }
    }
  }
  throw new Error('The list has no row for Luxembourg')
}
