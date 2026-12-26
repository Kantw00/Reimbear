import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// Each decision names the year it is for.
const FOR_2027 = { knownUntil: '2027-12-31' }

// The decision on mileage has a rate for `other vehicles`, 0.13 in 2026. It does not name the bicycle, which is left
// out.
// The rule cannot say what the decision adds per km. For any vehicle: 0.04 for each passenger carried for the employer.
// For a car: 0.10 with a trailer (0.09 in 2026), 0.15 with a caravan, 0.28 to 0.30 with a site hut or a load as heavy,
// 0.04 for goods above 80 kg or of a large size, 0.04 for a dog needed at work, and 0.12 (0.13 in 2025) on a forest
// road or a closed road works site.
export const FI: CountryRules = {
  country: 'FI',
  vat: [
    { from: '2024-01-01', value: { standard: 2400, reduced: [1400, 1000] } },
    { from: '2024-09-01', value: { standard: 2550, reduced: [1400, 1000] } },
    { from: '2026-01-01', value: { standard: 2550, reduced: [1350, 1000] } },
  ],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        rate('car', null, 'EUR', '0.57'),
        rate('motorcycle', null, 'EUR', '0.44'),
        rate('moped', null, 'EUR', '0.23'),
      ],
    },
    {
      from: '2025-01-01',
      value: [
        rate('car', null, 'EUR', '0.59'),
        rate('motorcycle', null, 'EUR', '0.45'),
        rate('moped', null, 'EUR', '0.24'),
      ],
    },
    {
      from: '2026-01-01',
      value: [
        rate('car', null, 'EUR', '0.55'),
        rate('motorcycle', null, 'EUR', '0.42'),
        rate('moped', null, 'EUR', '0.23'),
      ],
    },
    {
      from: '2027-01-01',
      value: [
        rate('car', null, 'EUR', '0.58', FOR_2027),
        rate('motorcycle', null, 'EUR', '0.44', FOR_2027),
        rate('moped', null, 'EUR', '0.24', FOR_2027),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 6,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://vero.fi/yritykset-ja-yhteisot/verot-ja-maksut/arvonlisaverotus/arvonlisaveroprosentit/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://vero.fi/yritykset-ja-yhteisot/verot-ja-maksut/arvonlisaverotus/arvonlisaveroprosentit/Arvonlisaverokantojen-muutostilanteet/',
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
      url: 'https://taxsummaries.pwc.com/finland/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.finlex.fi/fi/lainsaadanto/saadoskokoelma/2023/1028',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.veronmaksajat.fi/neuvot/henkiloverotus/tyo-elake-ja-etuudet/paivarahat-ja-kilometrikorvaukset/kilometrikorvaukset/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.taloustaito.fi/Vero/2023/kilometrikorvaus-2024-on-57-senttia--kotimaan-kokopaivaraha-nousee-kolmella-eurolla-ja-on-51-euroa/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.finlex.fi/fi/lainsaadanto/saadoskokoelma/2024/627',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.finlex.fi/fi/lainsaadanto/saadoskokoelma/2025/970',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://vero.fi/syventavat-vero-ohjeet/paatokset/47405/verohallinnon-paatos-verovapaista-matkakustannusten-korvauksista-vuonna-2027/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.veronmaksajat.fi/neuvot/henkiloverotus/tyo-elake-ja-etuudet/paivarahat-ja-kilometrikorvaukset/2026/kilometrikorvaukset-2027/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.finlex.fi/fi/lainsaadanto/1997/1336',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://sparkreceipt.com/fi/blog/kuittien-sailytysaika/',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
