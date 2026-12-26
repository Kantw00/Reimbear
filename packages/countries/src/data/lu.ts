import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The 14% rate is the intermediate rate, for the goods and services of annex C of the VAT law.
// The mileage rate is that of the state staff for their own car, which companies take as their reference.
export const LU: CountryRules = {
  country: 'LU',
  vat: [{ from: '2024-01-01', value: { standard: 1700, reduced: [1400, 800, 300] } }],
  mileage: [
    {
      from: '2015-08-01',
      value: [rate('car', null, 'EUR', '0.30')],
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
      url: 'https://pfi.public.lu/dam-assets/pdf/legislation/tva/circulaires/812-1-tva-taux-applicables-partir-01012024.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://impotsdirects.public.lu/dam-assets/fr/legislation/legi15/Memorial-A---N_-134-du-17-juillet-2015.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.pixie.lu/corpus/rh/38-0112/quels-sont-les-baremes-kilometriques-applicables-au-luxembourg-en-2026/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://guichet.public.lu/fr/entreprises/gestion-juridique-comptabilite/comptable/enregistrement/obligations-comptables.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.pixie.lu/corpus/rh/24-0055/quelle-est-la-duree-legale-de-conservation-des-donnees-liees-a-la-paie/',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
