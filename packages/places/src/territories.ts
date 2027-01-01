/** Countries with parts overseas, or beside them, that have a code of their own in ISO 3166-1. */
const PARTS: Record<string, string> = {
  AU: 'CC CX HM NF',
  CN: 'HK MO',
  DK: 'FO GL',
  FI: 'AX',
  FR: 'BL GF GP MF MQ NC PF PM RE TF WF YT',
  GB: 'AI BM FK GG GI GS IM IO JE KY MS PN SH TC VG',
  NL: 'AW BQ CW SX',
  NO: 'BV SJ',
  NZ: 'CK NU TK',
  US: 'AS GU MP PR UM VI',
}

export const TERRITORIES: readonly string[] = Object.values(PARTS).flatMap((parts) => parts.split(' '))

const MAIN = new Map(Object.entries(PARTS).flatMap(([main, parts]) => parts.split(' ').map((part) => [part, main])))

/** The country that a territory belongs to: `FR` for `RE`. Every other country is its own. */
export const mainCountryOf = (country: string): string => MAIN.get(country) ?? country
