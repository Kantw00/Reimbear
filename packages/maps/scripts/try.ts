// Finds two real places with the key in GEOAPIFY_API_KEY and measures the way between them, and shows what the package
// returns. It sends both texts to the provider and uses three credits or more, so no test and no CI job runs it.
//
//   pnpm --filter @reimbear/maps try "Bundesplatz 3, Bern" "Place de la Gare, Lausanne" [car|motorcycle|moped|bicycle]
import { createGeoapifyMaps, type VehicleKind } from '../src/index.ts'

const KINDS: readonly VehicleKind[] = ['car', 'motorcycle', 'moped', 'bicycle']

const [from, to, kind = 'car'] = process.argv.slice(2)
const apiKey = process.env.GEOAPIFY_API_KEY
const vehicleKind = KINDS.find((each) => each === kind)

if (!from || !to || !vehicleKind) {
  console.error('Usage: try.ts <from> <to> [car|motorcycle|moped|bicycle]')
  process.exitCode = 2
} else if (!apiKey) {
  console.error('Put the key of the provider in GEOAPIFY_API_KEY.')
  process.exitCode = 2
} else {
  const maps = createGeoapifyMaps({ apiKey })
  const found = []
  for (const text of [from, to]) {
    const suggested = await maps.suggest(text, { language: 'en', country: 'CH' })
    console.dir(suggested, { depth: null })
    if (suggested.ok && suggested.places[0]) found.push(suggested.places[0])
  }
  const [start, end] = found
  if (start && end) {
    const began = performance.now()
    const way = await maps.measure(start, end, vehicleKind)
    console.log(`${maps.name}, ${Math.round(performance.now() - began)} ms`)
    console.dir(way)
    if (!way.ok) process.exitCode = 1
  } else {
    process.exitCode = 1
  }
}
