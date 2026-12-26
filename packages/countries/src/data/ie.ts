import { rate, scale } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The 4.8% rate is for livestock.
// The scales count the kilometres of the calendar year. Revenue publishes a rate per band, and `plus` turns the sum of
// the bands into one amount: 1,500 km x (0.4180 - 0.7264) = -462.60.
// The full scale of a car is for the duties themselves. A journey only linked to the job, such as an approved course, a
// conference, a promotion competition or a weekend at home during a temporary transfer, has the options whose purpose
// is `reduced`: one rate, without bands. Revenue does not say whether those kilometres count in the bands of the full
// scale.
// There is no reduced rate for a motorcycle or a bicycle.
export const IE: CountryRules = {
  country: 'IE',
  vat: [{ from: '2024-01-01', value: { standard: 2300, reduced: [1350, 900, 480] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        scale('car', 'up-to-1200-cc', 'EUR', [
          [1500, '0.4180', '0'],
          [5500, '0.7264', '-462.60'],
          [25000, '0.3178', '1784.70'],
          [null, '0.2056', '4589.70'],
        ]),
        scale('car', '1201-to-1500-cc-or-electric', 'EUR', [
          [1500, '0.4340', '0'],
          [5500, '0.7918', '-536.70'],
          [25000, '0.3179', '2069.75'],
          [null, '0.2385', '4054.75'],
        ]),
        scale('car', 'over-1500-cc', 'EUR', [
          [1500, '0.5182', '0'],
          [5500, '0.9063', '-582.15'],
          [25000, '0.3922', '2245.40'],
          [null, '0.2587', '5582.90'],
        ]),
        rate('car', 'up-to-1200-cc', 'EUR', '0.2123', { purpose: 'reduced' }),
        rate('car', '1201-to-1500-cc-or-electric', 'EUR', '0.2380', { purpose: 'reduced' }),
        rate('car', 'over-1500-cc', 'EUR', '0.2596', { purpose: 'reduced' }),
        scale('motorcycle', 'up-to-150-cc', 'EUR', [
          [6437, '0.1448', '0'],
          [null, '0.0937', '328.9307'],
        ]),
        scale('motorcycle', '151-to-250-cc', 'EUR', [
          [6437, '0.2010', '0'],
          [null, '0.1331', '437.0723'],
        ]),
        scale('motorcycle', '251-to-600-cc', 'EUR', [
          [6437, '0.2372', '0'],
          [null, '0.1529', '542.6391'],
        ]),
        scale('motorcycle', 'over-600-cc', 'EUR', [
          [6437, '0.2859', '0'],
          [null, '0.1760', '707.4263'],
        ]),
        rate('bicycle', null, 'EUR', '0.08'),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 6,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://www.revenue.ie/en/vat/vat-rates/search-vat-rates/current-vat-rates.aspx',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/ireland/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.revenue.ie/en/employing-people/employee-expenses/travel-and-subsistence/civil-service-rates.aspx',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.revenue.ie/en/tax-professionals/tdm/income-tax-capital-gains-tax-corporation-tax/part-05/05-01-06.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.irishstatutebook.ie/eli/2014/act/38/section/285/enacted/en/html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.revenue.ie/en/starting-a-business/starting-a-business/keeping-records.aspx',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
