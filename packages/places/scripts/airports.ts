/** `places` are the names of cities that the airport may be for, the most likely first. */
export type Airport = {
  code: string
  name: string
  country: string
  lat: number
  lon: number
  isLarge: boolean
  places: string[]
}

/** The code of an entry in the file that is no airport: the one of Santa Claus at the North Pole. */
const NO_AIRPORT = 'XXX'

/** The airports with scheduled flights and a code of three letters, from the file of OurAirports. */
export function readAirports(csv: string): Airport[] {
  const [head = [], ...rows] = rowsOf(csv)
  const airports = rows.map((cells) => Object.fromEntries(head.map((name, index) => [name, cells[index] ?? ''])))
  return airports
    .filter(
      ({ scheduled_service: scheduled, type, iata_code: code = '' }) =>
        scheduled === 'yes' && type !== 'closed' && /^[A-Z]{3}$/.test(code) && code !== NO_AIRPORT,
    )
    .map(({ iata_code, name = '', iso_country, latitude_deg, longitude_deg, type, municipality = '' }) => ({
      ...{ code: iata_code ?? '', name, country: iso_country ?? '', isLarge: type === 'large_airport' },
      ...{ lat: Number(latitude_deg), lon: Number(longitude_deg) },
      places: [...placesIn(municipality), ...startsOf(name)],
    }))
}

/** `Paris (Orly, Val-de-Marne)` is Paris, then Orly. */
const placesIn = (municipality: string) => [
  municipality,
  ...municipality.split(/[(),/]| - /).map((part) => part.trim()),
]

/** `New York John F Kennedy Airport` may be for `New York John`, for `New York` or for `New`. */
function startsOf(name: string): string[] {
  const words = name.split(/[\s–-]+/)
  return [3, 2, 1].map((count) => words.slice(0, count).join(' '))
}

/** The cells of a file with commas, where a cell in quotes can hold commas, quotes and line breaks. */
function rowsOf(csv: string): string[][] {
  const rows: string[][] = [[]]
  for (const [, quoted, bare, end] of csv.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    rows.at(-1)?.push(quoted === undefined ? (bare ?? '') : quoted.replaceAll('""', '"'))
    if (end === '') break
    if (end !== ',') rows.push([])
  }
  return rows.filter((cells) => cells.length > 1)
}
