import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate pays the wear of the vehicle, without the fuel. What it pays is free of tax up to an amount a month.
export const LV: CountryRules = {
  country: 'LV',
  vat: [{ from: '2024-01-01', value: { standard: 2100, reduced: [1200, 500] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.04', { includesFuel: false, limits: { monthlyAmount: 57_00 } })],
    },
    {
      from: '2025-12-23',
      value: [rate('car', null, 'EUR', '0.08', { includesFuel: false, limits: { monthlyAmount: 115_00 } })],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 5,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://likumi.lv/ta/id/253451-pievienotas-vertibas-nodokla-likums',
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
      url: 'https://taxsummaries.pwc.com/latvia/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.ifinanses.lv/zinas/actual-palielina-kompensaciju-par-darbinieka-auto-izmantosanu/30030',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://lvportals.lv/e-konsultacijas/25694-personiga-auto-izmantosana-darba-vajadzibam-2022',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://www.vid.gov.lv/lv/media/33032/download', readOn: '2026-12-26', confirmed: true },
    { topic: 'retention', url: 'https://likumi.lv/ta/id/324249', readOn: '2026-12-26', confirmed: true },
  ],
}
