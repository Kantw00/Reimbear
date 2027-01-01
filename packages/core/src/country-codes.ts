// ISO 3166-1, the codes officially assigned: https://www.iso.org/obp/ui/#search/code/
// `Intl` is no source for them: it also knows codes that are not countries, such as EU, and has no list to ask for.
const LINES = [
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ',
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR',
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT',
  'JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO',
  'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY',
  'QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO',
  'TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW',
] as const

type CodesIn<Line extends string> = Line extends `${infer Code} ${infer Rest}` ? Code | CodesIn<Rest> : Line

/** The code of a country of the world, by ISO 3166-1. */
export type CountryCode = CodesIn<(typeof LINES)[number]>

/**
 * Where a company or a purchase can be: any country of the standard, and Kosovo, which has none in it. `XK` is the code
 * that the IBAN registry and the European Commission use for it. `Country` is narrower: a country that we have rules
 * for. Whatever needs rules takes a `Country`, and the compiler then asks what happens elsewhere.
 */
export type AnyCountry = CountryCode | 'XK'

const CODES = LINES.flatMap((line) => line.split(' ')) as CountryCode[]
const KNOWN: ReadonlySet<unknown> = new Set(CODES)

/** The codes of all of them, in alphabetical order. */
export const ANY_COUNTRY_CODES: readonly AnyCountry[] = [...CODES, 'XK' as const].sort()

/** Tells whether a value is the code of a country in ISO 3166-1. */
export function isCountryCode(value: unknown): value is CountryCode {
  return KNOWN.has(value)
}

/** Tells whether a value is the code of a country where a company or a purchase can be. */
export function isAnyCountry(value: unknown): value is AnyCountry {
  return isCountryCode(value) || value === 'XK'
}
