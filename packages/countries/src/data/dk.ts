import { rate, scale } from '../option.ts'
import type { CountryRules } from '../types.ts'

// Each order names the year it is for.
const FOR_2027 = { knownUntil: '2027-12-31' }

// The kilometres of the scale count per calendar year and per employer. A payment above the rate makes the whole amount
// taxable. The rate of the bicycle and the moped also covers an electric scooter.
export const DK: CountryRules = {
  country: 'DK',
  vat: [{ from: '2024-01-01', value: { standard: 2500, reduced: [] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        scale('car', null, 'DKK', [
          [20000, '3.79', '0'],
          [null, '2.23', '31200'],
        ]),
        scale('motorcycle', null, 'DKK', [
          [20000, '3.79', '0'],
          [null, '2.23', '31200'],
        ]),
        rate('moped', null, 'DKK', '0.62'),
        rate('bicycle', null, 'DKK', '0.62'),
      ],
    },
    {
      from: '2025-01-01',
      value: [
        scale('car', null, 'DKK', [
          [20000, '3.81', '0'],
          [null, '2.23', '31600'],
        ]),
        scale('motorcycle', null, 'DKK', [
          [20000, '3.81', '0'],
          [null, '2.23', '31600'],
        ]),
        rate('moped', null, 'DKK', '0.63'),
        rate('bicycle', null, 'DKK', '0.63'),
      ],
    },
    {
      from: '2026-01-01',
      value: [
        scale('car', null, 'DKK', [
          [20000, '3.94', '0'],
          [null, '2.28', '33200'],
        ]),
        scale('motorcycle', null, 'DKK', [
          [20000, '3.94', '0'],
          [null, '2.28', '33200'],
        ]),
        rate('moped', null, 'DKK', '0.64'),
        rate('bicycle', null, 'DKK', '0.64'),
      ],
    },
    {
      from: '2027-01-01',
      value: [
        scale(
          'car',
          null,
          'DKK',
          [
            [20000, '4.13', '0'],
            [null, '2.44', '33800'],
          ],
          FOR_2027,
        ),
        scale(
          'motorcycle',
          null,
          'DKK',
          [
            [20000, '4.13', '0'],
            [null, '2.44', '33800'],
          ],
          FOR_2027,
        ),
        rate('moped', null, 'DKK', '0.65', FOR_2027),
        rate('bicycle', null, 'DKK', '0.65', FOR_2027),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 5,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/denmark/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.retsinformation.dk/eli/lta/2023/1312',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.retsinformation.dk/eli/lta/2024/1189',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.retsinformation.dk/eli/lta/2025/1333',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.retsinformation.dk/eli/lta/2026/1008/pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.retsinformation.dk/eli/lta/2022/700/pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'retention', url: 'https://info.skat.dk/data.aspx?oid=2062750', readOn: '2026-12-26', confirmed: true },
  ],
}
