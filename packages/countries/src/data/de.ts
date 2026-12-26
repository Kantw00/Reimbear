import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rates are those of the Federal Travel Expenses Act, free of tax for every employer. No rate for a
// bicycle.
export const DE: CountryRules = {
  country: 'DE',
  vat: [{ from: '2024-01-01', value: { standard: 1900, reduced: [700] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        rate('car', null, 'EUR', '0.30'),
        rate('motorcycle', null, 'EUR', '0.20'),
        rate('moped', null, 'EUR', '0.20'),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 8,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://www.gesetze-im-internet.de/ustg_1980/__12.html',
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
      topic: 'mileage',
      url: 'https://www.gesetze-im-internet.de/estg/__9.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.gesetze-im-internet.de/brkg_2005/__5.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.haufe.de/id/beitrag/reisekosten-31-fahrtkosten-HI6520565.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.steuerschroeder.de/Werbungskosten_Reisekosten_bei_Dientreisen.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.gesetze-im-internet.de/hgb/__257.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.gesetze-im-internet.de/ao_1977/__147.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
