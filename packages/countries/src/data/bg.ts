import type { CountryRules } from '../types.ts'

// No rate per kilometre: the rules on business trips pay the fuel that the vehicle uses.
// The retention period is not confirmed: the Accountancy Act has one of 10 years and one of 3, and which of them covers
// a receipt is open to interpretation.
export const BG: CountryRules = {
  country: 'BG',
  vat: [{ from: '2024-01-01', value: { standard: 2000, reduced: [900] } }],
  mileage: null,
  electricSupplementPercent: null,
  retentionYears: null,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://lex.bg/laws/ldoc/2135533201', readOn: '2026-12-26', confirmed: true },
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
    {
      topic: 'mileage',
      url: 'https://kik-info.com/normativna-baza/naredbi/nks/',
      readOn: '2026-12-26',
      confirmed: false,
    },
    {
      topic: 'mileage',
      url: 'https://kik-info.com/stanovishta-na-nap/79234e67273ae2439f4ecfe263305a45',
      readOn: '2026-12-26',
      confirmed: false,
    },
    { topic: 'retention', url: 'https://lex.bg/laws/ldoc/2136697598', readOn: '2026-12-26', confirmed: false },
    {
      topic: 'retention',
      url: 'https://kik-info.com/danatsi/naruchnik-dopk/v/2026/FISH-I.V.4.php',
      readOn: '2026-12-26',
      confirmed: false,
    },
  ],
}
