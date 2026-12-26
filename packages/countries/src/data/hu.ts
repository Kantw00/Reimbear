import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

const WITHOUT_FUEL = { includesFuel: false }

// The mileage rate leaves out the fuel, which comes on top: the consumption set by law at the price that the tax
// authority publishes each month. The rate of 2024 was not confirmed.
export const HU: CountryRules = {
  country: 'HU',
  vat: [{ from: '2024-01-01', value: { standard: 2700, reduced: [1800, 500] } }],
  mileage: [
    {
      from: '2025-01-01',
      value: [rate('car', null, 'HUF', '15', WITHOUT_FUEL)],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 8,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://njt.jog.gov.hu/jogszabaly/2007-127-00-00', readOn: '2026-12-26', confirmed: true },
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
      url: 'https://nav.gov.hu/pfile/file?path=/ugyfeliranytu/nezzen-utana/inf_fuz/2025/08.-A-gepjarmuvek-uzemeltetesevel-kapcsolatos-koltsegek-elszamolasa-2025.-01.-31',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://nav.gov.hu/pfile/file?path=%2Fugyfeliranytu%2Fnezzen-utana%2Finf_fuz%2F2026%2F08.-A-gepjarmuvek-uzemeltetesevel-kapcsolatos-koltsegek-elszamolasa-2026.-01.-30',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'retention', url: 'https://net.jogtar.hu/szamv-tv', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'retention',
      url: 'https://adozona.hu/tb_jarulekok_nyugdij/Meddig_kell_jarnunk_az_irodat_ellepo_papirh_ALRY2Q',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
