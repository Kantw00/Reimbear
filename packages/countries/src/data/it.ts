import type { CountryRules } from '../types.ts'

// No single mileage rate: the reference is a cost per kilometre that depends on the exact model of the vehicle.
export const IT: CountryRules = {
  country: 'IT',
  vat: [{ from: '2024-01-01', value: { standard: 2200, reduced: [1000, 500, 400] } }],
  mileage: null,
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
      topic: 'mileage',
      url: 'https://www.studiopizzano.it/rimborsi-chilometrici-amministratori-tabelle-aci-prontuario-bilancio/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'retention',
      url: 'https://brocardi.it/codice-civile/libro-quinto/titolo-ii/capo-iii/sezione-iii/art2220.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.filodiritto.com/codici/codice-civile/capo-iii-delle-imprese-commerciali-e-delle-altre-imprese-soggette-registrazione/art-2220',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
