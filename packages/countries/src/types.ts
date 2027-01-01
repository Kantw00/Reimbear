import type { AnyCountry, Dated, KilometreRule, VatRates } from '@reimbear/core'

/** One way to be paid for the kilometres of a business trip in a private vehicle. */
export type MileageOption = {
  /** Unique within a country, and the same from one date to the next: `'car'`, `'car-5-cv'`, `'car-without-fuel'`. */
  id: string
  vehicle: 'car' | 'motorcycle' | 'moped' | 'bicycle'
  /**
   * What tells apart two options of the same vehicle, such as the fiscal horsepower in France (`'5-cv'`). The interface
   * translates it.
   */
  variant: string | null
  /**
   * Where a country has several systems side by side, the one that the option belongs to: `'quarterly'` or `'annual'`
   * in Belgium. A company chooses one and keeps to it, so its people are never offered both.
   */
  system: string | null
  /**
   * `'reduced'` where a country pays less for a journey that is only linked to the job, such as a conference or a
   * training course. `'any'` is for the duties themselves and, where the vehicle has no reduced option, for every trip.
   */
  purpose: 'any' | 'reduced'
  rule: KilometreRule
  /**
   * Up to where the rule holds. What is paid above is taxed, or needs a proof of the real costs. `yearlyKm` counts the
   * calendar year, and `monthlyAmount` is in the smallest unit of the currency. The rule itself knows nothing of them:
   * whoever pays has to compare.
   */
  limits: { yearlyKm: number | null; monthlyAmount: number | null }
  /** False where the amount covers the wear of the vehicle only. The fuel used is then owed on top. */
  includesFuel: boolean
  /** Whether a kilometre that was only started counts in full. The trip is then rounded up before the calculation. */
  roundsUpKilometre: boolean
  /**
   * The last day the amount was published for, where nothing that we know follows it. After that day the option still
   * answers, but the amount may have changed: show it as such. `null` when it holds until it is changed, or when the
   * next amount is in the data.
   */
  knownUntil: string | null
}

/** A document that was read for a topic, and the day it was read. A person can open its address. */
export type RuleSource = {
  topic: 'vat' | 'mileage' | 'retention'
  url: string
  readOn: string
  /** False where the documents gave no value that could be confirmed: they show why the topic has none. */
  confirmed: boolean
}

/** The rules of one country. Every list is sorted by date, and a value that no official text confirms is left out. */
export type CountryRules = {
  country: AnyCountry
  vat: readonly Dated<VatRates>[]
  /** All the options in force from each date. `null` when no rate per kilometre could be confirmed. */
  mileage: readonly Dated<readonly MileageOption[]>[] | null
  /** What a fully electric vehicle adds to the amount of the mileage rule, in percent. */
  electricSupplementPercent: readonly Dated<number>[] | null
  /** How many years a company keeps a receipt. `null` when the period could not be confirmed. */
  retentionYears: number | null
  /** Whether an accountant of the country has confirmed these rules. */
  checked: boolean
  sources: readonly RuleSource[]
}
