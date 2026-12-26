import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rates are maximums, all costs included. There is none for an electric car, whose engine has no capacity.
// Local trips are paid up to a number of kilometres a month, which the rule cannot say: at most 300 km where the town
// of work has up to 100,000 inhabitants, 500 km up to 500,000 and 700 km above, with higher limits for forestry and for
// rescue services. The monthly amount goes down by 1/22 for each working day of absence. Trips out of town have no such
// limit.
// Motor fuel was at the reduced rate of 8% for parts of 2026.
export const PL: CountryRules = {
  country: 'PL',
  vat: [{ from: '2024-01-01', value: { standard: 2300, reduced: [800, 500] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        rate('car', 'up-to-900-cc', 'PLN', '0.89'),
        rate('car', 'over-900-cc', 'PLN', '1.15'),
        rate('motorcycle', null, 'PLN', '0.69'),
        rate('moped', null, 'PLN', '0.42'),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 5,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://eli.gov.pl/eli/DU/2025/775/ogl', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-2024-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://eli.gov.pl/eli/DU/2023/5/ogl', readOn: '2026-12-26', confirmed: true },
    { topic: 'mileage', url: 'https://eli.gov.pl/eli/DU/2002/271/ogl/pol/pdf', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://poradnikprzedsiebiorcy.pl/-stawka-za-1-km-przebiegu-pojazdu-2026',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://lexlege.pl/ustawa-o-rachunkowosci/art-74/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://arslege.pl/ustawa-o-rachunkowosci/k174/s2598/',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
