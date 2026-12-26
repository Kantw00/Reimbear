import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

const WITHOUT_FUEL = { includesFuel: false }
const STARTED = { ...WITHOUT_FUEL, roundsUpKilometre: true }

// The mileage rates leave out the fuel used, which is owed on top of them. Since 2025 a kilometre that was only started
// is paid in full. The rule cannot say that the rate of a car is 15% higher with a trailer.
export const SK: CountryRules = {
  country: 'SK',
  vat: [
    { from: '2024-01-01', value: { standard: 2000, reduced: [1000, 500] } },
    { from: '2025-01-01', value: { standard: 2300, reduced: [1900, 500] } },
  ],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.252', WITHOUT_FUEL), rate('motorcycle', null, 'EUR', '0.071', WITHOUT_FUEL)],
    },
    {
      from: '2024-05-01',
      value: [rate('car', null, 'EUR', '0.265', WITHOUT_FUEL), rate('motorcycle', null, 'EUR', '0.075', WITHOUT_FUEL)],
    },
    {
      from: '2025-01-01',
      value: [rate('car', null, 'EUR', '0.265', STARTED), rate('motorcycle', null, 'EUR', '0.075', STARTED)],
    },
    {
      from: '2025-03-01',
      value: [rate('car', null, 'EUR', '0.281', STARTED), rate('motorcycle', null, 'EUR', '0.080', STARTED)],
    },
    {
      from: '2025-06-01',
      value: [rate('car', null, 'EUR', '0.296', STARTED), rate('motorcycle', null, 'EUR', '0.085', STARTED)],
    },
    {
      from: '2026-01-01',
      value: [rate('car', null, 'EUR', '0.313', STARTED), rate('motorcycle', null, 'EUR', '0.090', STARTED)],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 10,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://static.slov-lex.sk/static/SK/ZZ/2004/222/20240101.print.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-2024-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://static.slov-lex.sk/static/SK/ZZ/2004/222/20250101.print.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://static.slov-lex.sk/static/SK/ZZ/2004/222/20260101.print.html',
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
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/static/SK/ZZ/2002/283/20250101.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/pdf/SK/ZZ/2023/247/ZZ_2023_247_20230701.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.podnikajte.sk/stravne-a-pracovne-cesty/zakladna-nahrada-za-1-km-od-1-5-2024',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/static/SK/ZZ/2024/73/20240501.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://employment.gov.sk/sk/praca-zamestnanost/vztah-zamestnanca-zamestnavatela/cestovne-nahrady/urcenie-sum-nahrad/urcenie-sum-nahrad-2.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/pdf/SK/ZZ/2025/22/ZZ_2025_22.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/pdf/SK/ZZ/2025/97/ZZ_2025_97.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://static.slov-lex.sk/pdf/SK/ZZ/2025/340/ZZ_2025_340.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.podnikajte.sk/stravne-a-pracovne-cesty/zakladna-nahrada-za-1km-pri-pouziti-motoroveho-vozidla-od-1-1-2026',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://static.slov-lex.sk/pdf/SK/ZZ/2002/431/ZZ_2002_431_20260601.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://podpora.financnasprava.sk/263497-Uchov%C3%A1vanie-a-ochrana-%C3%BA%C4%8Dtovnej-dokument%C3%A1cie',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
