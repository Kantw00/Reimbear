import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The decree on mileage names no vehicle. Only the car is confirmed.
export const SI: CountryRules = {
  country: 'SI',
  vat: [{ from: '2024-01-01', value: { standard: 2200, reduced: [950, 500] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.43')],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 10,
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
      url: 'https://taxsummaries.pwc.com/slovenia/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://pisrs.si/api/datoteke/integracije/358600520',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://data.si/blog/visina-pogoji-kilometrine/', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'retention',
      url: 'https://www.racunovodstvo.net/zakonodaja/zddv/86-clen',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.fu.gov.si/fileadmin/Internet/Davki_in_druge_dajatve/Podrocja/Davek_na_dodano_vrednost/Opis/Racuni.doc',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
