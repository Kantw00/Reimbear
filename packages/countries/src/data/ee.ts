import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate is free of tax up to an amount a month, for each employer.
// It covers the car only; other vehicles are paid at their documented cost.
export const EE: CountryRules = {
  country: 'EE',
  vat: [
    { from: '2024-01-01', value: { standard: 2200, reduced: [900, 500] } },
    { from: '2025-01-01', value: { standard: 2200, reduced: [1300, 900] } },
    { from: '2025-07-01', value: { standard: 2400, reduced: [1300, 900] } },
  ],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.30', { limits: { monthlyAmount: 335_00 } })],
    },
    {
      from: '2025-01-01',
      value: [rate('car', null, 'EUR', '0.50', { limits: { monthlyAmount: 550_00 } })],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 7,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://www.riigiteataja.ee/akt/101072023002', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://emta.ee/ariklient/maksud-ja-tasumine/kaibemaks/kaibemaksumaarad-ja-maksuvaba-kaive/kaibemaksumaaraga-9-maksustatav-kaive',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://emta.ee/ariklient/maksud-ja-tasumine/kaibemaks/kaibemaksumaarad-ja-maksuvaba-kaive/kaibemaksumaaraga-13-maksustatav-kaive',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://emta.ee/ariklient/maksud-ja-tasumine/kaibemaks/kaibemaksumaarad-ja-maksuvaba-kaive/uldine-kaibemaksumaar',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/estonia/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://cobalt.legal/?p=42813', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://www.oiguskantsler.ee/sites/default/files/field_document2/6iguskantsleri_seisukoht_vastuolu_mittetuvastamise_kohta_mootorrattaga_tehtud_tooalaste_soitude_huvitamisest.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://emta.ee/ariklient/maksud-ja-tasumine/tulumaks-ja-sotsiaalmaks/erisoodustused/maksuvaba-huvitise-piirmaarad',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://globaltaxnews.ey.com/news/2025-0186', readOn: '2026-12-26', confirmed: true },
    { topic: 'mileage', url: 'https://www.riigiteataja.ee/akt/102072025018', readOn: '2026-12-26', confirmed: true },
    { topic: 'retention', url: 'https://www.riigiteataja.ee/akt/110072025003', readOn: '2026-12-26', confirmed: true },
  ],
}
