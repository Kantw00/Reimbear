import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// VAT of the mainland: Madeira and the Azores have other rates.
// The sources contradict each other on the motorcycle, which is left out. A rise of the mileage rate was announced in
// November 2026, and no published text was found.
export const PT: CountryRules = {
  country: 'PT',
  vat: [{ from: '2024-01-01', value: { standard: 2300, reduced: [1300, 600] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.40')],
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
      url: 'https://taxsummaries.pwc.com/portugal/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.unl.pt/sites/default/files/legislacao_ajudascusto.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://apcmc.pt/legislacao/ajudas-de-custo-2024/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.aiccopn.pt/wp-content/uploads/2026/03/20260320-Ajudas-custo.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/CIVA_REP/Pages/iva52.aspx',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://occ.pt/pt-pt/noticias/arquivo-de-faturas-e-outros-documentos',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
