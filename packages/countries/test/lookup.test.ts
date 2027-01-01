import { COUNTRY_CODES, type Country, type Dated } from '@reimbear/core'
import { describe, expect, test } from 'vitest'
import {
  electricSupplementOn,
  isKnownRate,
  type MileageOption,
  mileageOn,
  RatesUnknown,
  retentionYears,
  rulesOf,
  vatRatesOn,
} from '../src/index.ts'

function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** Every change of a list, with the value that it replaces. The first value of a list replaces nothing we know. */
function changesOf<T>(country: Country, list: readonly Dated<T>[]) {
  return list.slice(1).map((entry, index) => {
    // The list without its first entry is one place behind the full list.
    const before = list[index] as Dated<T>
    return { country, day: entry.from, before: before.value, after: entry.value }
  })
}

const vatChanges = COUNTRY_CODES.flatMap((code) => changesOf(code, rulesOf(code).vat))
const mileageChanges = COUNTRY_CODES.flatMap((code) => changesOf(code, rulesOf(code).mileage ?? []))

describe('VAT rates of a day', () => {
  test.each(vatChanges)('$country changes on $day, not a day earlier', ({ country, day, before, after }) => {
    expect(before).not.toEqual(after)
    expect(vatRatesOn(country, dayBefore(day))).toEqual(before)
    expect(vatRatesOn(country, day)).toEqual(after)
  })

  // Austria: https://www.usp.gv.at/aktuelles/newsliste/neuer_ustsatz.html
  // Estonia: https://emta.ee/ariklient/maksud-ja-tasumine/kaibemaks/kaibemaksumaarad-ja-maksuvaba-kaive/uldine-kaibemaksumaar
  // Spain: https://sede.agenciatributaria.gob.es/Sede/iva/novedades-iva/novedades-normativa-2024/principales-novedades-tributarias-introducidas-real-junio.html
  // Finland: https://vero.fi/yritykset-ja-yhteisot/verot-ja-maksut/arvonlisaverotus/arvonlisaveroprosentit/Arvonlisaverokantojen-muutostilanteet/
  // Lithuania: https://www.infolex.lt/ta/66285:str19
  // Romania: https://static.anaf.ro/static/10/Brasov/Brasov/tva_2025.pdf
  // Slovakia: https://static.slov-lex.sk/static/SK/ZZ/2004/222/20250101.print.html
  test('the countries that changed a rate since 2024 are these', () => {
    const texts = vatChanges.map(({ country, day, before, after }) => {
      const [old, now] = [before, after].map((rates) => [rates.standard, ...rates.reduced].join(' '))
      return `${country} ${day}: ${old} -> ${now}`
    })
    expect(texts).toEqual([
      'AT 2026-07-01: 2000 1300 1000 -> 2000 1300 1000 490',
      'EE 2025-01-01: 2200 900 500 -> 2200 1300 900',
      'EE 2025-07-01: 2200 1300 900 -> 2400 1300 900',
      'ES 2024-10-01: 2100 1000 500 400 -> 2100 1000 750 400 200',
      'ES 2025-01-01: 2100 1000 750 400 200 -> 2100 1000 400',
      'FI 2024-09-01: 2400 1400 1000 -> 2550 1400 1000',
      'FI 2026-01-01: 2550 1400 1000 -> 2550 1350 1000',
      'LT 2026-01-01: 2100 900 500 -> 2100 1200 500',
      'RO 2025-08-01: 1900 900 500 -> 2100 1100',
      'SK 2025-01-01: 2000 1000 500 -> 2300 1900 500',
    ])
  })

  test('a day before the first known date has no rates, and the error names the country and the day', () => {
    expect(() => vatRatesOn('CH', '2023-12-31')).toThrow(RatesUnknown)
    expect(() => vatRatesOn('CH', '2023-12-31')).toThrow(
      expect.objectContaining({ country: 'CH', date: '2023-12-31', message: expect.stringMatching(/CH.*2023-12-31/) }),
    )
  })
})

describe('mileage options of a day', () => {
  test.each(mileageChanges)('$country changes on $day, not a day earlier', ({ country, day, before, after }) => {
    expect(before).not.toEqual(after)
    expect(mileageOn(country, dayBefore(day))).toEqual(before)
    expect(mileageOn(country, day)).toEqual(after)
  })

  test.each<[Country, string, string, string | undefined, string | undefined]>([
    // https://www.oesterreich.gv.at/de/themen/steuern_und_finanzen/unterstuetzungen_beihilfen_und_foerderungen/pendlerpauschale_und_kilometergeld/Seite.350300.html
    ['AT', '2025-01-01', 'car', '0.42', '0.50'],
    ['AT', '2025-07-01', 'car', '0.50', '0.50'],
    ['AT', '2025-07-01', 'moped', '0.50', '0.25'],
    // https://www.socialsecurity.be/employer/instructions/dmfa/fr/latest/instructions/salary/particularcases/expensesreimbursement.html
    ['BE', '2026-04-01', 'car-quarterly', '0.4326', '0.4571'],
    ['BE', '2026-05-01', 'car-quarterly', '0.4571', '0.4841'],
    ['BE', '2026-06-01', 'car-quarterly', '0.4841', '0.5055'],
    ['BE', '2026-07-01', 'car-quarterly', '0.5055', '0.4440'],
    ['BE', '2026-07-01', 'car-annual', '0.4449', '0.4761'],
    // Circular 775, https://www.ejustice.just.fgov.be/mopdf/2026/12/18_2.pdf#page=288
    ['BE', '2027-01-01', 'car-quarterly', '0.4452', '0.4497'],
    // The bicycle allowance is set for one year, and no official text gives the amount of 2027 yet: see `knownUntil`.
    ['BE', '2027-01-01', 'bicycle', '0.37', '0.37'],
    // https://www.estv.admin.ch/dam/de/sd-web/afP1GDFr8gE3/dbst-form-lohna-wegleitung-2026-de.pdf
    ['CH', '2026-01-01', 'car', '0.70', '0.75'],
    // https://www.epravo.cz/_dataPublic/sbirky/2026/Sb_2026_301_PZZ.pdf
    ['CZ', '2027-01-01', 'car-without-fuel', '5.90', '6.00'],
    // https://www.retsinformation.dk/eli/lta/2026/1008/pdf
    ['DK', '2027-01-01', 'bicycle', '0.64', '0.65'],
    // https://emta.ee/ariklient/maksud-ja-tasumine/tulumaks-ja-sotsiaalmaks/erisoodustused/maksuvaba-huvitise-piirmaarad
    ['EE', '2025-01-01', 'car', '0.30', '0.50'],
    // https://vero.fi/syventavat-vero-ohjeet/paatokset/47405/verohallinnon-paatos-verovapaista-matkakustannusten-korvauksista-vuonna-2027/
    ['FI', '2027-01-01', 'car', '0.55', '0.58'],
    // https://www.vid.gov.lv/lv/media/33032/download
    ['LV', '2025-12-23', 'car-without-fuel', '0.04', '0.08'],
    // https://www.rijksoverheid.nl/vraag-en-antwoord/inkomstenbelasting/wat-is-de-maximale-kilometervergoeding-die-ik-van-mijn-werkgever-kan-ontvangen
    ['NL', '2026-01-01', 'bicycle', '0.23', '0.25'],
    // https://static.slov-lex.sk/pdf/SK/ZZ/2025/340/ZZ_2025_340.pdf
    ['SK', '2026-01-01', 'car-without-fuel', '0.296', '0.313'],
  ])('%s, %s, %s: from %s to %s', (country, day, id, before, after) => {
    const perKm = (date: string) => {
      const rule = mileageOn(country, date)?.find((option) => option.id === id)?.rule
      return rule?.kind === 'rate' ? rule.perKm : undefined
    }
    expect(perKm(dayBefore(day))).toBe(before)
    expect(perKm(day)).toBe(after)
  })

  test.each<[Country, string, string, number, number]>([
    // France: 5,000 km x 0.636 = 3,180; 6,000 km x 0.357 + 1,395 = 3,537; 30,000 km x 0.427 = 12,810.
    // https://bofip.impots.gouv.fr/bofip/2185-PGP.html/identifiant=BOI-BAREME-000001-20230720
    ['FR', '2026-12-26', 'car-5-cv', 5000, 3180],
    ['FR', '2026-12-26', 'car-5-cv', 6000, 3537],
    ['FR', '2026-12-26', 'car-5-cv', 30000, 12810],
    // Denmark: 20,000 km x 3.94 + 5,000 km x 2.28 = 90,200, and for 2027 20,000 x 4.13 + 5,000 x 2.44 = 94,800.
    // https://www.retsinformation.dk/api/pdf/252475 and https://www.retsinformation.dk/eli/lta/2026/1008/pdf
    ['DK', '2026-12-26', 'car', 25000, 90200],
    ['DK', '2027-01-01', 'motorcycle', 25000, 94800],
    // Ireland, up to 1,200 cc: 1,500 x 0.4180 + 4,000 x 0.7264 + 19,500 x 0.3178 + 1,000 x 0.2056 = 9,935.30.
    // 1,201 to 1,500 cc: 1,500 x 0.4340 + 4,000 x 0.7918 + 500 x 0.3179 = 3,977.15.
    // Over 1,500 cc: 1,500 x 0.5182 + 1,000 x 0.9063 = 1,683.60.
    // Motorcycle of 151 to 250 cc: 6,437 x 0.2010 + 563 x 0.1331 = 1,368.7723.
    // https://www.revenue.ie/en/employing-people/employee-expenses/travel-and-subsistence/civil-service-rates.aspx
    ['IE', '2026-12-26', 'car-up-to-1200-cc', 26000, 9935.3],
    ['IE', '2026-12-26', 'car-1201-to-1500-cc-or-electric', 6000, 3977.15],
    ['IE', '2026-12-26', 'car-over-1500-cc', 2500, 1683.6],
    ['IE', '2026-12-26', 'motorcycle-151-to-250-cc', 7000, 1368.7723],
  ])('%s, %s, %s: a year of %i km pays %d', (country, day, id, km, total) => {
    const rule = mileageOn(country, day)?.find((option) => option.id === id)?.rule
    if (rule?.kind !== 'scale') throw new Error(`${id} has no scale`)
    const band = rule.bands.find(({ upToKm }) => upToKm === null || km <= upToKm)
    expect(km * Number(band?.perKm) + Number(band?.plus)).toBeCloseTo(total, 6)
  })

  // https://www.revenue.ie/en/tax-professionals/tdm/income-tax-capital-gains-tax-corporation-tax/part-05/05-01-06.pdf
  test('Ireland has a reduced rate for each class of car, lower than its full scale up to 25,000 km', () => {
    const options = mileageOn('IE', '2026-12-26') ?? []
    const reduced = options.filter(({ purpose }) => purpose === 'reduced')
    expect(reduced).toHaveLength(3)
    for (const { id, vehicle, variant, rule } of reduced) {
      const isFull = (option: MileageOption) =>
        option.purpose === 'any' && option.vehicle === vehicle && option.variant === variant
      const full = options.find(isFull)?.rule
      if (rule.kind !== 'rate' || full?.kind !== 'scale') throw new Error(`${id} has no full scale beside it`)
      // The last band, above 25,000 km a year, is as low as the reduced rate, or lower.
      expect(full.bands.slice(0, 3).every((band) => Number(band.perKm) > Number(rule.perKm))).toBe(true)
    }
  })

  test('a country without a confirmed rate has none, and neither has a day before the first known one', () => {
    expect(mileageOn('IT', '2026-12-26')).toBeNull()
    expect(mileageOn('HU', '2024-12-31')).toBeNull()
    expect(mileageOn('HU', '2025-01-01')).not.toBeNull()
  })
})

describe('conditions of a mileage option', () => {
  const optionOn = (country: Country, day: string, id: string) =>
    mileageOn(country, day)?.find((option) => option.id === id) as MileageOption
  const idsWhere = (matches: (option: MileageOption) => boolean) =>
    COUNTRY_CODES.flatMap((code) => {
      const options = (rulesOf(code).mileage ?? []).flatMap((entry) => entry.value).filter(matches)
      return [...new Set(options.map(({ id }) => `${code} ${id}`))]
    })

  test.each<[Country, string, string, MileageOption['limits']]>([
    // 335 EUR a month, then 550: https://emta.ee/ariklient/maksud-ja-tasumine/tulumaks-ja-sotsiaalmaks/erisoodustused/maksuvaba-huvitise-piirmaarad
    ['EE', '2024-12-31', 'car', { yearlyKm: null, monthlyAmount: 33_500 }],
    ['EE', '2025-01-01', 'car', { yearlyKm: null, monthlyAmount: 55_000 }],
    // 57 EUR a month, then 115: https://www.vid.gov.lv/lv/media/33032/download
    ['LV', '2025-12-22', 'car-without-fuel', { yearlyKm: null, monthlyAmount: 5_700 }],
    ['LV', '2025-12-23', 'car-without-fuel', { yearlyKm: null, monthlyAmount: 11_500 }],
    // https://www.oesterreich.gv.at/de/themen/steuern_und_finanzen/unterstuetzungen_beihilfen_und_foerderungen/pendlerpauschale_und_kilometergeld/Seite.350300.html
    ['AT', '2026-12-26', 'car', { yearlyKm: 30_000, monthlyAmount: null }],
    ['AT', '2024-12-31', 'bicycle', { yearlyKm: 1_500, monthlyAmount: null }],
    ['AT', '2025-01-01', 'bicycle', { yearlyKm: 3_000, monthlyAmount: null }],
    ['AT', '2026-12-26', 'bicycle', { yearlyKm: 3_000, monthlyAmount: null }],
    // https://www.bdo.be/getattachment/8a9ed28f-0c76-4b7e-8b9f-28604dbd1450/Fixed-business-expenses-TAX-07-2026-FR-(2).pdf?lang=fr-BE
    ['BE', '2026-12-26', 'moped-annual', { yearlyKm: 24_000, monthlyAmount: null }],
    ['BE', '2026-12-26', 'bicycle', { yearlyKm: null, monthlyAmount: null }],
    ['CH', '2026-12-26', 'car', { yearlyKm: null, monthlyAmount: null }],
  ])('%s, %s, %s has the limits %j', (country, day, id, limits) => {
    expect(optionOn(country, day, id).limits).toEqual(limits)
  })

  test('only these options have a limit', () => {
    expect(idsWhere(({ limits }) => limits.yearlyKm !== null || limits.monthlyAmount !== null)).toEqual([
      'AT car',
      'AT motorcycle',
      'AT moped',
      'AT bicycle',
      'BE car-quarterly',
      'BE motorcycle-quarterly',
      'BE moped-quarterly',
      'BE car-annual',
      'BE motorcycle-annual',
      'BE moped-annual',
      'EE car',
      'LV car-without-fuel',
    ])
  })

  test('only these options leave out the fuel, which is paid on top', () => {
    expect(idsWhere(({ includesFuel }) => !includesFuel)).toEqual([
      'CZ car-without-fuel',
      'CZ motorcycle-without-fuel',
      'HU car-without-fuel',
      'LV car-without-fuel',
      'SK car-without-fuel',
      'SK motorcycle-without-fuel',
    ])
  })

  test('only Ireland has a rate for journeys that are linked to the job but are not part of it', () => {
    expect(idsWhere(({ purpose }) => purpose === 'reduced')).toEqual([
      'IE car-up-to-1200-cc-reduced',
      'IE car-1201-to-1500-cc-or-electric-reduced',
      'IE car-over-1500-cc-reduced',
    ])
  })

  // "za každý aj začatý kilometer jazdy", which the version before 1 January 2025 does not say:
  // https://static.slov-lex.sk/static/SK/ZZ/2002/283/20250101.html
  test('only Slovakia pays a kilometre that was only started in full, since 2025', () => {
    expect(idsWhere(({ roundsUpKilometre }) => roundsUpKilometre)).toEqual([
      'SK car-without-fuel',
      'SK motorcycle-without-fuel',
    ])
    expect(optionOn('SK', '2024-12-31', 'car-without-fuel').roundsUpKilometre).toBe(false)
    expect(optionOn('SK', '2025-01-01', 'car-without-fuel').roundsUpKilometre).toBe(true)
  })

  test.each<[Country, string, string, string]>([
    // The circular gives the first quarter of 2027: https://www.ejustice.just.fgov.be/mopdf/2026/12/18_2.pdf#page=288
    ['BE', 'car-quarterly', '0.4497', '2027-03-31'],
    // From 1 July 2026 to 30 June 2027.
    ['BE', 'car-annual', '0.4761', '2027-06-30'],
    ['BE', 'bicycle', '0.37', '2026-12-31'],
    // Texts that name the year 2027 in their title.
    // https://www.epravo.cz/_dataPublic/sbirky/2026/Sb_2026_301_PZZ.pdf
    ['CZ', 'car-without-fuel', '6.00', '2027-12-31'],
    // https://www.retsinformation.dk/eli/lta/2026/1008/pdf
    ['DK', 'bicycle', '0.65', '2027-12-31'],
    // https://vero.fi/syventavat-vero-ohjeet/paatokset/47405/verohallinnon-paatos-verovapaista-matkakustannusten-korvauksista-vuonna-2027/
    ['FI', 'car', '0.58', '2027-12-31'],
  ])('%s, %s: %s still answers after its last known day, %s', (country, id, perKm, knownUntil) => {
    const option = optionOn(country, '2028-02-01', id)
    expect(option.rule).toMatchObject({ kind: 'rate', perKm })
    expect(option.knownUntil).toBe(knownUntil)
  })

  test('the rates of the other countries hold until they are changed', () => {
    const countries = COUNTRY_CODES.filter((code) =>
      mileageOn(code, '2028-02-01')?.some(({ knownUntil }) => knownUntil !== null),
    )
    expect(countries).toEqual(['BE', 'CZ', 'DK', 'FI'])
  })

  test('a rate that the data replaces in time has no last known day', () => {
    expect(optionOn('BE', '2026-12-26', 'car-quarterly').knownUntil).toBeNull()
    expect(optionOn('BE', '2026-12-26', 'car-annual').knownUntil).toBe('2027-06-30')
    expect(optionOn('DK', '2026-12-26', 'car').knownUntil).toBeNull()
  })

  test('a Belgian company chooses between two systems, which cover the same vehicles', () => {
    expect(idsWhere(({ system }) => system !== null).every((id) => id.startsWith('BE '))).toBe(true)
    for (const { value } of rulesOf('BE').mileage ?? []) {
      const vehicles = (name: string) => value.filter(({ system }) => system === name).map(({ vehicle }) => vehicle)
      expect(vehicles('quarterly')).toEqual(['car', 'motorcycle', 'moped'])
      expect(vehicles('annual')).toEqual(vehicles('quarterly'))
    }
  })
})

test('the supplement of an electric vehicle on a day', () => {
  // https://bofip.impots.gouv.fr/bofip/2185-PGP.html/identifiant=BOI-BAREME-000001-20230720
  expect(electricSupplementOn('FR', '2026-12-26')).toBe(20)
  expect(electricSupplementOn('FR', '2023-12-31')).toBeNull()
  expect(electricSupplementOn('CH', '2026-12-26')).toBeNull()
})

describe('isKnownRate', () => {
  test.each<[Country, string, number, boolean]>([
    ['CH', '2026-12-26', 810, true],
    ['CH', '2026-12-26', 260, true],
    ['CH', '2026-12-26', 770, false],
    ['CH', '2026-12-26', 8.1, false],
    ['SK', '2024-12-31', 2000, true],
    ['SK', '2025-01-01', 2000, false],
    ['SK', '2025-01-01', 2300, true],
    // Every country exempts some purchases from VAT.
    ['DK', '2026-12-26', 0, true],
    ['DK', '2026-12-26', -0, true],
    ['CH', '2024-01-01', 810, true],
  ])('%s, %s, %d: %s', (country, day, rate, known) => {
    expect(isKnownRate(country, day, rate)).toBe(known)
  })

  // 770 was the right rate that day: an answer of false would call a correct receipt wrong.
  test.each([770, 810, 0])('does not answer before the first known day: %d', (rate) => {
    expect(() => isKnownRate('CH', '2023-12-31', rate)).toThrow(RatesUnknown)
  })
})

test('only France adds a part for an electric vehicle: 20% on its scale', () => {
  // https://bofip.impots.gouv.fr/bofip/2185-PGP.html/identifiant=BOI-BAREME-000001-20230720
  const withSupplement = COUNTRY_CODES.filter((code) => rulesOf(code).electricSupplementPercent !== null)
  expect(withSupplement).toEqual(['FR'])
  expect(rulesOf('FR').electricSupplementPercent).toEqual([{ from: '2024-01-01', value: 20 }])
})

test('receipts are kept for ten years where the period is not confirmed', () => {
  expect(rulesOf('GR').retentionYears).toBeNull()
  expect(retentionYears('GR')).toBe(10)
  expect(retentionYears('DE')).toBe(8)
})

test.each(['2026-1-1', '2026-02-29', '26/12/2026', '2026-12-26T00:00:00Z', ''])('%j is not a day', (date) => {
  expect(() => vatRatesOn('FR', date)).toThrow(RangeError)
  expect(() => mileageOn('IT', date)).toThrow(RangeError)
  expect(() => electricSupplementOn('IT', date)).toThrow(RangeError)
  expect(() => isKnownRate('FR', date, 0)).toThrow(RangeError)
})

test('of a country without rules of ours nothing is known, and nothing is guessed', () => {
  for (const country of ['GB', 'US', 'JP', 'KE', 'XK'] as const) {
    expect(rulesOf(country)).toEqual({
      country,
      vat: [],
      mileage: null,
      electricSupplementPercent: null,
      retentionYears: null,
      checked: false,
      sources: [],
    })
    expect(mileageOn(country, '2026-12-26')).toBeNull()
    expect(electricSupplementOn(country, '2026-12-26')).toBeNull()
    expect(retentionYears(country)).toBeNull()
    // Not even that nothing is taxed at zero.
    expect(() => vatRatesOn(country, '2026-12-26')).toThrow(RatesUnknown)
    expect(() => isKnownRate(country, '2026-12-26', 0)).toThrow(RatesUnknown)
  }
})

test('what is not the code of a country is refused', () => {
  expect(() => rulesOf('UK' as Country)).toThrow(RangeError)
  expect(() => retentionYears('toString' as Country)).toThrow(RangeError)
  expect(() => isKnownRate('ch' as Country, '2026-12-26', 0)).toThrow(RangeError)
})
