import { describe, expect, test } from 'vitest'
import { allCities } from '../src/cities.ts'
import { cityByCode, cityById, cityByName, type Language, searchCities } from '../src/index.ts'

const found = (text: string, language: Language = 'en', limit?: number) =>
  searchCities(text, language, limit).map(({ name, country }) => `${name} ${country}`)

describe('searchCities finds what people type', () => {
  test.each([
    ['geneve', 'Geneva CH'],
    ['Genève', 'Geneva CH'],
    ['Genf', 'Geneva CH'],
    ['ginevra', 'Geneva CH'],
    ['GENEV', 'Geneva CH'],
    ['zuerich', 'Zurich CH'],
    ['zürich', 'Zurich CH'],
    ['Zurigo', 'Zurich CH'],
    ['münchen', 'Munich DE'],
    ['muenchen', 'Munich DE'],
    ['munchen', 'Munich DE'],
    ['Munich', 'Munich DE'],
    ['Monaco di Baviera', 'Munich DE'],
    ['Köln', 'Cologne DE'],
    ['koeln', 'Cologne DE'],
    ['São Paulo', 'São Paulo BR'],
    ['sao paulo', 'São Paulo BR'],
    ['Basel', 'Basel CH'],
    ['Bâle', 'Basel CH'],
    ['st gallen', 'St. Gallen CH'],
    ['St. Gallen', 'St. Gallen CH'],
    ['saint-gall', 'St. Gallen CH'],
    ['laquila', undefined],
    ["l'aquila", 'L’Aquila IT'],
    ['aquila', 'L’Aquila IT'],
    ['København', 'Copenhagen DK'],
    ['kobenhavn', 'Copenhagen DK'],
    ['Łódź', 'Lodz PL'],
    ['lodz', 'Lodz PL'],
    ['東京', 'Tokyo JP'],
    ['Αθήνα', 'Athens GR'],
    ['москва', 'Moscow RU'],
    ['Bombay', 'Mumbai IN'],
    ['the hague', 'The Hague NL'],
    ['den haag', 'The Hague NL'],
    ['prishtina', 'Pristina XK'],
    ['Basle', 'Basel CH'],
    ['Eriwan', 'Yerevan AM'],
    ['Kiew', 'Kyiv UA'],
  ])('%s', (text, first) => {
    expect(found(text)[0]).toBe(first)
  })

  test.each([
    ['ny', 'New York US'],
    ['N.Y.', 'New York US'],
    ['JFK', 'New York US'],
    ['nyc', 'New York US'],
    ['ewr', 'New York US'],
    ['LHR', 'London GB'],
    ['lon', 'London GB'],
    ['GVA', 'Geneva CH'],
    ['NRT', 'Tokyo JP'],
    ['MXP', 'Milan IT'],
    // One airport, whose three codes are those of two cities.
    ['BSL', 'Basel CH'],
    ['EAP', 'Basel CH'],
    ['MLH', 'Mulhouse FR'],
  ])('%s is a code', (text, first) => {
    expect(found(text)[0]).toBe(first)
  })

  test('a code counts only when it is complete', () => {
    expect(found('jf', 'en', 20)).not.toContain('New York US')
  })

  test('the airport of Santa Claus is not in the list', () => {
    expect(cityByName('XXX', null)).toBeNull()
    expect(found('North Pole')).toEqual([])
  })

  test('the beginning of any word of a name', () => {
    expect(found('janeiro')).toContain('Rio de Janeiro BR')
    expect(found('york').slice(0, 2)).toEqual(['York GB', 'New York US'])
    expect(found('ondon')).not.toContain('London GB')
  })

  test('the whole name comes before a longer one, and more people before fewer', () => {
    expect(found('London').slice(0, 2)).toEqual(['London GB', 'London CA'])
    expect(found('Paris')[0]).toBe('Paris FR')
    // Its code, and the largest of those that begin so.
    expect(found('rom')[0]).toBe('Rome IT')
    // San in Mali is a whole name, before every San Francisco.
    expect(found('san')[0]).toBe('San ML')
  })

  test('Saint-Denis is in two countries', () => {
    expect(found('Saint-Denis').slice(0, 2)).toEqual(['Saint-Denis RE', 'Saint-Denis FR'])
  })

  test('a city is named in the language that is asked for, whatever was typed', () => {
    expect(found('Geneva', 'fr')).toEqual(['Genève CH'])
    expect(found('Geneva', 'de')).toEqual(['Genf CH'])
    expect(found('Geneva', 'it')).toEqual(['Ginevra CH'])
    expect(found('london', 'fr')[0]).toBe('Londres GB')
    // Where the list has no name of its own in a language, it has the English one.
    expect(found('Houston', 'it')[0]).toBe('Houston US')
  })

  test('two cities of a country with the same name are told apart by their region', () => {
    const portlands = searchCities('Portland', 'en').filter(({ country }) => country === 'US')
    expect(portlands.map(({ name, region }) => [name, region])).toEqual([
      ['Portland', 'Oregon'],
      ['Portland', 'Maine'],
    ])
    expect(searchCities('Geneva', 'en')[0]?.region).toBeNull()
  })

  test.each([
    ['Redmond', ['Washington', 'Oregon']],
    ['Portsmouth', ['Virginia', 'New Hampshire']],
    ['Roswell', ['Georgia', 'New Mexico']],
    ['Quincy', ['Massachusetts', 'Illinois']],
  ])('%s in the United States is also the larger one, which has no airport', (name, expected) => {
    const same = searchCities(name, 'en', 20).filter((one) => one.country === 'US' && one.name === name)
    expect(same.map(({ region }) => region)).toEqual(expected)
  })

  test('a city says its region when a town that is not in the list has its name', () => {
    // Cleveland in Tennessee has 43,898 people. Berlin in Schleswig-Holstein has 520, and nobody means it.
    expect(searchCities('Cleveland', 'en')[0]).toMatchObject({ country: 'US', region: 'Ohio' })
    expect(searchCities('Berlin', 'en')[0]).toMatchObject({ country: 'DE', region: null })
  })

  test('nothing for an empty text, for signs only and for a name that nobody has', () => {
    expect(found('')).toEqual([])
    expect(found('  - ')).toEqual([])
    expect(found('Xyzzyville')).toEqual([])
    expect(found('a'.repeat(10_000))).toEqual([])
  })

  test('each city once, and at most as many as asked for', () => {
    const many = searchCities('s', 'en', 20)
    expect(many).toHaveLength(20)
    expect(new Set(many.map(({ id }) => id)).size).toBe(20)
    expect(searchCities('s', 'en', 3)).toEqual(many.slice(0, 3))
    expect(searchCities('s', 'en')).toHaveLength(8)
    for (const limit of [0, 21, 2.5, Number.NaN]) expect(() => searchCities('s', 'en', limit)).toThrow(RangeError)
  })

  test('quick enough for every key', () => {
    searchCities('warm', 'en')
    const texts = [...'abcdefghijklmnopqrstuvwxyz'].flatMap((letter) => [letter, `${letter}a`, `sa${letter}`])
    const began = performance.now()
    for (const text of texts) searchCities(text, 'en', 20)
    // The mean, because another program can take the processor for a moment. It is about 0.1 ms.
    expect((performance.now() - began) / texts.length).toBeLessThan(5)
  })
})

describe('cityByName gives one city or none', () => {
  const idOf = (name: string, country: string | null) => cityByName(name, country)?.names.en ?? null

  test('a name in any language, with or without accents', () => {
    expect(idOf('GENÈVE', 'CH')).toBe('Geneva')
    expect(idOf('Geneve', 'CH')).toBe('Geneva')
    expect(idOf('Zuerich', 'CH')).toBe('Zurich')
    expect(idOf('  Milano ', 'IT')).toBe('Milan')
    expect(idOf('東京', 'JP')).toBe('Tokyo')
  })

  test('only a whole name, in that country', () => {
    expect(idOf('Gen', 'CH')).toBeNull()
    expect(idOf('Paris', 'IT')).toBeNull()
    expect(idOf('London', 'CA')).toBe('London')
    expect(cityByName('London', 'CA')?.country).toBe('CA')
    expect(idOf('', 'CH')).toBeNull()
  })

  test('nothing when two have the name', () => {
    expect(idOf('Portland', 'US')).toBeNull()
    // Frankfurt am Main, and Frankfurt (Oder).
    expect(idOf('Frankfurt', 'DE')).toBeNull()
    expect(idOf('Frankfurt am Main', 'DE')).toBe('Frankfurt am Main')
    expect(idOf('London', null)).toBeNull()
    expect(idOf('Lisboa', null)).toBe('Lisbon')
  })

  test('nothing when the other one is not in the list, unless it is a village', () => {
    for (const name of ['Redmond', 'Portsmouth', 'Roswell', 'Quincy', 'Bloomington', 'Cleveland']) {
      expect(cityByName(name, 'US')).toBeNull()
    }
    expect(cityByName('Portsmouth', 'GB')?.country).toBe('GB')
    expect(idOf('Berlin', 'DE')).toBe('Berlin')
    expect(idOf('Houston', 'US')).toBe('Houston')
    // Bristol in Connecticut has 60,000 people, and is in no list.
    expect(idOf('Bristol', 'GB')).toBe('Bristol')
    expect(idOf('Bristol', null)).toBeNull()
  })

  test('the accents decide between two that differ in nothing else', () => {
    expect(idOf('Münster', 'DE')).toBe('Münster')
    expect(idOf('Munster', 'DE')).toBe('Munster')
  })

  test('a receipt from an overseas region can name the country or the region', () => {
    expect(cityByName('Saint-Denis', 'FR')).toBeNull()
    expect(cityByName('Saint-Denis', 'RE')?.country).toBe('RE')
    expect(cityByName('Nouméa', 'FR')?.country).toBe('NC')
    // San Jose is also on a small island of the Northern Marianas.
    expect(cityByName('San Jose', 'US')?.country).toBe('US')
  })

  test('the code of an airport', () => {
    expect(idOf('JFK', null)).toBe('New York')
    expect(idOf('CDG', 'FR')).toBe('Paris')
    expect(idOf('CDG', 'US')).toBeNull()
  })

  test('nothing when the text is the code of one city and the name of another', () => {
    // Cairo or Cádiz, Athens or Ath, Porto Alegre or Poá.
    expect(cityByName('CAI', null)).toBeNull()
    expect(cityByName('ATH', null)).toBeNull()
    expect(cityByName('POA', 'BR')).toBeNull()
    // A code has no accents, and the airport of Athens is not in Belgium.
    expect(idOf('Poá', 'BR')).toBe('Poá')
    expect(idOf('Ath', 'BE')).toBe('Ath')
  })

  test('a code never gives another city than its own', () => {
    const wrong = [...allCities().values()].flatMap(({ id, country, codes }) =>
      codes.filter((code) => [null, country].some((one) => ![id, undefined].includes(cityByName(code, one)?.id))),
    )
    expect(wrong).toEqual([])
  })
})

describe('cityByCode reads the code of a flight ticket', () => {
  test.each([
    ['CAI', 'Cairo'],
    ['ATH', 'Athens'],
    ['WAW', 'Warsaw'],
    ['SAN', 'San Diego'],
    ['MAN', 'Manchester'],
    ['POA', 'Porto Alegre'],
    ['UBA', 'Uberaba'],
    [' gva ', 'Geneva'],
  ])('%s', (code, city) => {
    expect(cityByCode(code)?.names.en).toBe(city)
  })

  test('nothing for a name, for an abbreviation and for a code that the list does not have', () => {
    for (const text of ['Ulm (DE)', 'Bra!', 'NY', 'Geneva', 'XXX', '']) expect(cityByCode(text)).toBeNull()
  })

  test('every code of three letters', () => {
    for (const { id, codes } of allCities().values()) {
      for (const code of codes.filter((one) => one.length === 3)) expect(cityByCode(code)?.id).toBe(id)
    }
  })

  test.each([
    // Each has a larger town of the same name, up to 118 km away.
    ['OCE', 4_364_312],
    ['BED', 4_930_183],
    ['NRR', 4_563_378],
    ['KZR', 323_897],
    // An airport that is named after a larger city as well.
    ['WUS', 1_922_014],
    ['RFD', 4_907_959],
  ])('%s is in the town where the airport stands', (code, id) => {
    expect(cityByCode(code)?.id).toBe(id)
    expect(cityById(id)).not.toBeNull()
  })

  test('an airport of a large city is not in the village beside it', () => {
    expect(['MXP', 'LHR', 'DEL', 'ABV', 'STN'].map((code) => cityByCode(code)?.names.en)).toEqual([
      'Milan',
      'London',
      'Delhi',
      'Abuja',
      'London',
    ])
  })
})
