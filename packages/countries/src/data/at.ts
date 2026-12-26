import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The 4.9% rate covers listed basic foods, not restaurants. The 19% of Jungholz and Mittelberg is regional and left
// out.
// The mileage allowance is free of tax up to a number of kilometres a year. The 30,000 km are those of all the vehicles
// of the person together. The 1,500 km of a bicycle before 2025 were found only for the deduction by the employee. The
// rule cannot say that each passenger adds 0.05 per km, and 0.15 from 1 January 2025.
export const AT: CountryRules = {
  country: 'AT',
  vat: [
    { from: '2024-01-01', value: { standard: 2000, reduced: [1300, 1000] } },
    { from: '2026-07-01', value: { standard: 2000, reduced: [1300, 1000, 490] } },
  ],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        rate('car', null, 'EUR', '0.42', { limits: { yearlyKm: 30_000 } }),
        rate('motorcycle', null, 'EUR', '0.24', { limits: { yearlyKm: 30_000 } }),
        rate('moped', null, 'EUR', '0.24', { limits: { yearlyKm: 30_000 } }),
        rate('bicycle', null, 'EUR', '0.38', { limits: { yearlyKm: 1_500 } }),
      ],
    },
    {
      from: '2025-01-01',
      value: [
        rate('car', null, 'EUR', '0.50', { limits: { yearlyKm: 30_000 } }),
        rate('motorcycle', null, 'EUR', '0.50', { limits: { yearlyKm: 30_000 } }),
        rate('moped', null, 'EUR', '0.50', { limits: { yearlyKm: 30_000 } }),
        rate('bicycle', null, 'EUR', '0.50', { limits: { yearlyKm: 3_000 } }),
      ],
    },
    {
      from: '2025-07-01',
      value: [
        rate('car', null, 'EUR', '0.50', { limits: { yearlyKm: 30_000 } }),
        rate('motorcycle', null, 'EUR', '0.25', { limits: { yearlyKm: 30_000 } }),
        rate('moped', null, 'EUR', '0.25', { limits: { yearlyKm: 30_000 } }),
        rate('bicycle', null, 'EUR', '0.25', { limits: { yearlyKm: 3_000 } }),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 7,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://www.usp.gv.at/aktuelles/newsliste/neuer_ustsatz.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://www.bmf.gv.at/rechtsnews/steuern-rechtsnews/neue-gesetze/2026/bundesgesetz-mit-dem-das-umsatzsteuergesetz-1994-geaendert-wird.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.oesterreich.gv.at/de/themen/steuern_und_finanzen/unterstuetzungen_beihilfen_und_foerderungen/pendlerpauschale_und_kilometergeld/Seite.350300.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.wko.at/lohnverrechnung/fahrtkostenverguetung-kilometergeld',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10003940&Paragraf=132',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10001702&Paragraf=212',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
