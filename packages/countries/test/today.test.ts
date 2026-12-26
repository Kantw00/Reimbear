import { COUNTRY_CODES, type Country } from '@reimbear/core'
import { expect, test } from 'vitest'
import { type MileageOption, mileageOn, retentionYears, vatRatesOn } from '../src/index.ts'

/** VAT rates in hundredths of a percent, the years a receipt is kept, and the mileage options. */
type Row = [vat: string, years: number, mileage: string[] | null]

// What the data says on 26 December 2026. A figure that changes here changes what people are paid or may deduct: its
// source, in the data file of the country, has to be read again.
const TABLE: Record<Country, Row> = {
  AT: ['2000: 1300 1000 490', 7, ['car 0.50', 'motorcycle 0.25', 'moped 0.25', 'bicycle 0.25']],
  BE: [
    '2100: 1200 600',
    7,
    [
      'car-quarterly 0.4452',
      'motorcycle-quarterly 0.4452',
      'moped-quarterly 0.4452',
      'car-annual 0.4761',
      'motorcycle-annual 0.4761',
      'moped-annual 0.4761',
      'bicycle 0.37',
    ],
  ],
  BG: ['2000: 900', 10, null],
  CH: ['810: 380 260', 10, ['car 0.75']],
  CY: ['1900: 900 500 300', 6, null],
  CZ: ['2100: 1200', 10, ['car-without-fuel 5.90', 'motorcycle-without-fuel 1.60']],
  DE: ['1900: 700', 8, ['car 0.30', 'motorcycle 0.20', 'moped 0.20']],
  DK: [
    '2500:',
    5,
    ['car 20000:3.94+0 *:2.28+33200', 'motorcycle 20000:3.94+0 *:2.28+33200', 'moped 0.64', 'bicycle 0.64'],
  ],
  EE: ['2400: 1300 900', 7, ['car 0.50']],
  ES: ['2100: 1000 400', 6, ['car 0.26']],
  FI: ['2550: 1350 1000', 6, ['car 0.55', 'motorcycle 0.42', 'moped 0.23']],
  FR: [
    '2000: 1000 550 210',
    10,
    [
      'car-3-cv-or-less 5000:0.529+0 20000:0.316+1065 *:0.370+0',
      'car-4-cv 5000:0.606+0 20000:0.340+1330 *:0.407+0',
      'car-5-cv 5000:0.636+0 20000:0.357+1395 *:0.427+0',
      'car-6-cv 5000:0.665+0 20000:0.374+1457 *:0.447+0',
      'car-7-cv-or-more 5000:0.697+0 20000:0.394+1515 *:0.470+0',
      'motorcycle-1-to-2-cv 3000:0.395+0 6000:0.099+891 *:0.248+0',
      'motorcycle-3-to-5-cv 3000:0.468+0 6000:0.082+1158 *:0.275+0',
      'motorcycle-over-5-cv 3000:0.606+0 6000:0.079+1583 *:0.343+0',
      'moped 3000:0.315+0 6000:0.079+711 *:0.198+0',
    ],
  ],
  GR: ['2400: 1300 600 400', 10, null],
  HR: ['2500: 1300 500', 11, ['car 0.50']],
  HU: ['2700: 1800 500', 8, ['car-without-fuel 15']],
  IE: [
    '2300: 1350 900 480',
    6,
    [
      'car-up-to-1200-cc 1500:0.4180+0 5500:0.7264+-462.60 25000:0.3178+1784.70 *:0.2056+4589.70',
      'car-1201-to-1500-cc-or-electric 1500:0.4340+0 5500:0.7918+-536.70 25000:0.3179+2069.75 *:0.2385+4054.75',
      'car-over-1500-cc 1500:0.5182+0 5500:0.9063+-582.15 25000:0.3922+2245.40 *:0.2587+5582.90',
      'car-up-to-1200-cc-reduced 0.2123',
      'car-1201-to-1500-cc-or-electric-reduced 0.2380',
      'car-over-1500-cc-reduced 0.2596',
      'motorcycle-up-to-150-cc 6437:0.1448+0 *:0.0937+328.9307',
      'motorcycle-151-to-250-cc 6437:0.2010+0 *:0.1331+437.0723',
      'motorcycle-251-to-600-cc 6437:0.2372+0 *:0.1529+542.6391',
      'motorcycle-over-600-cc 6437:0.2859+0 *:0.1760+707.4263',
      'bicycle 0.08',
    ],
  ],
  IT: ['2200: 1000 500 400', 10, null],
  LT: ['2100: 1200 500', 10, null],
  LU: ['1700: 1400 800 300', 10, ['car 0.30']],
  LV: ['2100: 1200 500', 5, ['car-without-fuel 0.08']],
  MT: ['1800: 1200 700 500', 10, null],
  NL: ['2100: 900', 7, ['car 0.25', 'motorcycle 0.25', 'moped 0.25', 'bicycle 0.25']],
  PL: ['2300: 800 500', 5, ['car-up-to-900-cc 0.89', 'car-over-900-cc 1.15', 'motorcycle 0.69', 'moped 0.42']],
  PT: ['2300: 1300 600', 10, ['car 0.40']],
  RO: ['2100: 1100', 5, null],
  SE: ['2500: 1200 600', 7, ['car 2.50']],
  SI: ['2200: 950 500', 10, ['car 0.43']],
  SK: ['2300: 1900 500', 10, ['car-without-fuel 0.313', 'motorcycle-without-fuel 0.090']],
}

function describeOption({ id, rule }: MileageOption): string {
  if (rule.kind === 'rate') return `${id} ${rule.perKm}`
  return [id, ...rule.bands.map(({ upToKm, perKm, plus }) => `${upToKm ?? '*'}:${perKm}+${plus}`)].join(' ')
}

test.each(COUNTRY_CODES)('%s on 26 December 2026', (code) => {
  const vat = vatRatesOn(code, '2026-12-26')
  const row: Row = [
    [`${vat.standard}:`, ...vat.reduced].join(' '),
    retentionYears(code),
    mileageOn(code, '2026-12-26')?.map(describeOption) ?? null,
  ]
  expect(row).toEqual(TABLE[code])
})
