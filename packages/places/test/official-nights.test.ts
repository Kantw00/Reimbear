import { describe, expect, test } from 'vitest'
import {
  cityById,
  cityByName,
  exampleMeals,
  OFFICIAL_NIGHTS_SOURCE,
  officialNights,
  officialRows,
} from '../src/index.ts'

// The letter of the German Finance Ministry of 5 December 2025: its address is in the source.
const rows = officialRows()

describe('the rows of the letter', () => {
  test('214 of them, for 166 countries and 48 places in them', () => {
    expect(rows).toHaveLength(214)
    expect(new Set(rows.map(({ written }) => written)).size).toBe(166)
    const places = rows.filter(({ place }) => place !== null && place !== 'im Übrigen')
    expect(places).toHaveLength(48)
    expect(rows.filter(({ place }) => place === 'im Übrigen')).toHaveLength(18)
  })

  test.each([
    // As the letter has them, in euros: written, place, a whole day, a night.
    ['Ägypten', null, 50, 112],
    ['Schweiz', 'Bern', 82, 195],
    ['Schweiz', 'Genf', 70, 197],
    ['Schweiz', 'im Übrigen', 70, 195],
    ['Frankreich', 'Paris sowie die Departments 77, 78, 91 bis 95', 58, 159],
    ['Frankreich', 'im Übrigen', 53, 105],
    ['Vereinigtes Königreich von Großbritannien und Nordirland', 'London', 66, 163],
    ['Vereinigte Staaten von Amerika (USA)', 'New York City', 66, 308],
    ['Japan', 'Tokio', 50, 285],
    ['China', 'Hongkong', 83, 209],
    ['Angola', null, 40, 368],
    ['Dänemark', null, 75, 183],
    ['Zypern', null, 42, 125],
  ])('%s, %s', (written, place, day, night) => {
    const row = rows.find((one) => one.written === written && one.place === place)
    expect(row).toMatchObject({ day: day * 100, night: night * 100 })
  })

  test('every place is a city or a region of the list of cities, in its country', () => {
    for (const { country, place, cityIds, region } of rows) {
      const ids = [...cityIds, ...(region?.cityIds ?? [])]
      expect(ids.map((id) => cityById(id)?.country)).toEqual(ids.map(() => country))
      const isNamed = place !== null && place !== 'im Übrigen' && country !== 'HK'
      expect(ids.length > 0).toBe(isNamed)
    }
  })

  test('the source is named', () => {
    expect(OFFICIAL_NIGHTS_SOURCE).toMatchObject({ date: '2025-12-05', reference: 'IV C 5 - S 2353/00094/007/012' })
  })
})

describe('the amounts to take over', () => {
  const nights = officialNights()
  const nightIn = (country: string, city: string | null) => {
    const cityId = city === null ? null : cityByName(city, country)?.id
    return nights.find((one) => one.country === country && one.cityId === cityId)
  }

  test('each country and each city once', () => {
    const keys = nights.map(({ country, cityId }) => `${country} ${cityId}`)
    expect(new Set(keys).size).toBe(keys.length)
    // 166 countries of the letter, Hong Kong, nine that share the amounts of another one, and 45 territories.
    expect(nights.filter(({ cityId }) => cityId === null)).toHaveLength(221)
  })

  test('a city, and the rest of its country', () => {
    expect(nightIn('CH', 'Genève')?.night).toBe(19_700)
    expect(nightIn('CH', null)?.night).toBe(19_500)
    expect(nightIn('CH', 'Zurich')).toBeUndefined()
    expect(nightIn('US', 'New York')?.night).toBe(30_800)
    expect(nightIn('XK', null)?.night).toBe(7_100)
    // A traveller to New Delhi says Delhi as well.
    expect(nightIn('IN', 'Delhi')?.night).toBe(21_100)
    expect(nightIn('IN', 'New Delhi')?.night).toBe(21_100)
  })

  test('a region is the cities in it, and says so', () => {
    expect(nightIn('FR', 'Paris')).toMatchObject({ night: 15_900, region: null })
    // Versailles is in the department 78, Saint-Denis in 93.
    expect(nightIn('FR', 'Versailles')).toMatchObject({ night: 15_900, region: 'paris-region' })
    expect(nights.find(({ cityId }) => cityId === 2980916)).toMatchObject({ night: 15_900, region: 'paris-region' })
    expect(nightIn('FR', 'Lyon')).toBeUndefined()
    expect(nightIn('ES', 'Las Palmas de Gran Canaria')).toMatchObject({ night: 10_300, region: 'canary-islands' })
  })

  test('the countries that the letter names below its list', () => {
    expect(nightIn('FM', null)?.night).toBe(nightIn('PH', null)?.night)
    expect(nightIn('SR', null)?.night).toBe(20_300)
  })

  test('a territory that the letter does not name has the amount of its mother country', () => {
    expect(nightIn('RE', null)).toEqual({ country: 'RE', cityId: null, night: 10_500, region: null })
    expect(nightIn('PR', null)?.night).toBe(nightIn('US', null)?.night)
    expect(nightIn('GL', null)?.night).toBe(18_300)
    // It has an own row, under China.
    expect(nightIn('HK', null)?.night).toBe(20_900)
    // Nobody lives on Bouvet Island.
    expect(nightIn('BV', null)).toBeUndefined()
  })

  test('a country that the letter does not name is not in it, and neither is Germany', () => {
    expect(nightIn('DE', null)).toBeUndefined()
    expect(nightIn('IQ', null)).toBeUndefined()
  })
})

describe('the example for meals', () => {
  test('in Switzerland, the guide values of the model of the Swiss Tax Conference', () => {
    expect(exampleMeals('CH')).toMatchObject({
      ...{ currency: 'CHF', breakfast: 1_500, lunch: 3_500, dinner: 4_000, day: 9_000, splitBy: null },
      source: { publisher: 'Schweizerische Steuerkonferenz' },
    })
  })

  test('in Germany, 28 euros: a fifth for breakfast and two fifths for each other meal', () => {
    // https://www.gesetze-im-internet.de/estg/__9.html, paragraph 4a, sentences 3 and 8.
    expect(exampleMeals('DE')).toMatchObject({
      currency: 'EUR',
      breakfast: 560,
      lunch: 1_120,
      dinner: 1_120,
      day: 2_800,
    })
  })

  test('elsewhere, the amount of the letter, split as the law does', () => {
    // The letter itself works out that a fifth of the 75 euros of Denmark is 15.
    expect(exampleMeals('DK')).toMatchObject({
      breakfast: 1_500,
      lunch: 3_000,
      dinner: 3_000,
      day: 7_500,
      country: 'DK',
    })
    // The rest of France, and not Paris.
    expect(exampleMeals('FR')).toMatchObject({ breakfast: 1_060, lunch: 2_120, dinner: 2_120, day: 5_300 })
  })

  test('a country without a row says whose amount it has', () => {
    expect(exampleMeals('RE')).toMatchObject({ day: 5_300, country: 'FR' })
    expect(exampleMeals('GD')).toMatchObject({ day: 6_600, country: 'TT' })
    expect(exampleMeals('IQ')).toMatchObject({ day: 6_300, country: 'LU' })
    expect(exampleMeals('XK').country).toBe('XK')
    for (const code of ['Suisse', 'ZZ', 'EU', 'ch', '']) expect(() => exampleMeals(code)).toThrow(RangeError)
  })

  test('the meals of every country are whole cents, and together a day', () => {
    for (const { country } of rows) {
      const { breakfast, lunch, dinner, day } = exampleMeals(country)
      expect([breakfast, lunch, dinner].every(Number.isInteger)).toBe(true)
      expect(breakfast + lunch + dinner).toBe(day)
    }
  })
})
