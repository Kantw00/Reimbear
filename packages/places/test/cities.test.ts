import { readFileSync, statSync } from 'node:fs'
import { isCountryCode } from '@reimbear/core'
import { describe, expect, test } from 'vitest'
import { allCities } from '../src/cities.ts'
import { type City, cityById, cityByName, distanceKm, LANGUAGES } from '../src/index.ts'

const file = new URL('../data/cities.tsv', import.meta.url)
const cities = [...allCities().values()]

function named(name: string, country: string): City {
  const city = cityByName(name, country)
  if (!city) throw new Error(`${name} is not in the list`)
  return city
}

describe('the list', () => {
  test('is small enough for the repository, and names its sources and their licence', () => {
    expect(statSync(file).size).toBeLessThan(2_000_000)
    const notes = readFileSync(file, 'utf8').split('\nid\t')[0]
    for (const text of ['GeoNames', 'https://creativecommons.org/licenses/by/4.0/', 'OurAirports', 'Files of 20']) {
      expect(notes).toContain(text)
    }
  })

  test('has every row in the same form', () => {
    expect(cities.length).toBeGreaterThan(12_000)
    for (const { id, country, lat, lon, people, names } of cities) {
      const isRight =
        Number.isInteger(id) &&
        id > 0 &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180 &&
        Number.isInteger(people) &&
        people >= 0 &&
        (isCountryCode(country) || country === 'XK') &&
        LANGUAGES.every((language) => names[language] !== '' && names[language] === names[language].trim())
      if (!isRight) expect.unreachable(`${id} ${names.en}`)
    }
  })

  test('gives a code to one city only', () => {
    const codes = cities.flatMap((city) => city.codes)
    expect(codes.filter((code, index) => codes.indexOf(code) !== index)).toEqual([])
    // OurAirports has 4,138 airports with a code and scheduled flights. The others are far from any town.
    expect(codes.length).toBeGreaterThan(3_600)
  })

  test('has the capitals, however small they are', () => {
    // Nauru has no capital, and Yaren is where its parliament is.
    for (const [name, country] of [
      ['Vaduz', 'LI'],
      ['San Marino', 'SM'],
      ['Monaco', 'MC'],
      ['Valletta', 'MT'],
      ['Funafuti', 'TV'],
      ['Yaren', 'NR'],
      ['Thimphu', 'BT'],
      ['Pristina', 'XK'],
    ] as const) {
      expect(named(name, country).country).toBe(country)
    }
  })

  test('has the towns of Europe from 15,000 people, and elsewhere the cities from 100,000 or with an airport', () => {
    expect(named('Nyon', 'CH').people).toBeGreaterThan(15_000)
    expect(named('Queenstown', 'NZ').people).toBeLessThan(100_000)
    expect(cities.filter(({ country }) => country === 'CH').length).toBeGreaterThan(60)
  })

  test('keeps two cities of the same name that touch each other, in two states', () => {
    const regions = cities.filter(({ names }) => names.en === 'Kansas City').map(({ region }) => region)
    expect(regions.sort()).toEqual(['Kansas', 'Missouri'])
  })

  test('shows the name of a city, and not of the land around it or a transcription', () => {
    const around = /^(borough|distretto|district|kabupaten|préfecture|prefettura|provinz|provincia|province) |kommune$/i
    expect(cities.flatMap(({ names }) => Object.values(names)).filter((name) => around.test(name))).toEqual([])
    const inGerman = (id: number) => cityById(id)?.names.de
    expect([1816670, 3081368, 1853909].map(inGerman)).toEqual(['Peking', 'Breslau', 'Osaka'])
    // Queenstown and Timaru.
    expect([6204696, 2181133].map((id) => cityById(id)?.names.it)).toEqual(['Queenstown', 'Timaru'])
  })

  test('has no quarter of a city', () => {
    expect(cities.filter(({ names }) => /^Paris \d|Kreis/.test(names.en))).toEqual([])
  })
})

test('a city is found again by its identifier', () => {
  expect(cityById(2660646)).toEqual({
    ...{ id: 2660646, country: 'CH', lat: 46.2, lon: 6.15, people: expect.any(Number), region: null },
    names: { en: 'Geneva', fr: 'Genève', de: 'Genf', it: 'Ginevra' },
  })
  expect(cityById(1)).toBeNull()
})

/*
 * The distances between the airports, computed from the file of OurAirports. A city is up to 30 km from its airport, so
 * that the distance between two cities can differ by the sum of both.
 */
test.each([
  ['Geneva', 'CH', 'New York', 'US', 6_201],
  ['Geneva', 'CH', 'Lisbon', 'PT', 1_496],
  ['Geneva', 'CH', 'Zurich', 'CH', 230],
  ['Geneva', 'CH', 'Dubai', 'AE', 4_920],
  ['Geneva', 'CH', 'Dakar', 'SN', 4_121],
  ['Zurich', 'CH', 'Singapore', 'SG', 10_306],
] as const)('from %s (%s) to %s (%s)', (from, itsCountry, to, country, airports) => {
  const km = distanceKm(named(from, itsCountry), named(to, country))
  expect(Number.isInteger(km)).toBe(true)
  expect(Math.abs(km - airports)).toBeLessThanOrEqual(40)
  expect(distanceKm(named(to, country), named(from, itsCountry))).toBe(km)
})

test('a city is at no distance from itself, and opposite points are half the earth apart', () => {
  expect(distanceKm({ lat: 46.2, lon: 6.15 }, { lat: 46.2, lon: 6.15 })).toBe(0)
  // Half the circumference of a sphere with a radius of 6,371.009 km.
  expect(distanceKm({ lat: 90, lon: 0 }, { lat: -90, lon: 0 })).toBe(20_015)
})
