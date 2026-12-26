import type { CountryRules } from '../types.ts'

// No mileage rate: the rules for public staff pay 7.5 litres of fuel for 100 km.
export const RO: CountryRules = {
  country: 'RO',
  vat: [
    { from: '2024-01-01', value: { standard: 1900, reduced: [900, 500] } },
    { from: '2025-08-01', value: { standard: 2100, reduced: [1100] } },
  ],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: 5,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://static.anaf.ro/static/10/Brasov/Brasov/tva_2025.pdf',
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
      url: 'https://legislatie.just.ro/Public/DetaliiDocument/205001',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'retention',
      url: 'https://static.anaf.ro/static/10/Anaf/legislatie/OMF_1447_2023.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.contzilla.ro/termene-noi-pentru-arhivarea-documentelor-contabile/',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
