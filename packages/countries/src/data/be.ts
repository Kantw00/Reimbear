import { rate } from '../option.ts'
import type { CountryRules, MileageOption } from '../types.ts'

const MOTOR_VEHICLES = ['car', 'motorcycle', 'moped'] as const
const LIMITS = { yearlyKm: 24_000 }

/** The amount that follows an index every quarter, and followed it every month from April to June 2026. */
function quarterly(perKm: string, knownUntil: string | null = null): MileageOption[] {
  const conditions = { system: 'quarterly', limits: LIMITS, knownUntil }
  return MOTOR_VEHICLES.map((vehicle) => rate(vehicle, null, 'EUR', perKm, conditions))
}

/** The amount that changes each July. */
function annual(perKm: string, knownUntil: string | null = null): MileageOption[] {
  const conditions = { system: 'annual', limits: LIMITS, knownUntil }
  return MOTOR_VEHICLES.map((vehicle) => rate(vehicle, null, 'EUR', perKm, conditions))
}

/** The amount is set for one year, and that of 2027 is not published. */
const BICYCLE = rate('bicycle', null, 'EUR', '0.37', { knownUntil: '2026-12-31' })

// Two mileage systems exist side by side, and a company keeps the one it chose. Above 24,000 km a year the employer has
// to prove the real costs. Before 2026 the bicycle allowance was confirmed for commuting only. It has a yearly limit,
// 3,700 EUR in 2026, which is stated for commuting; whether business trips count in it is not confirmed.
export const BE: CountryRules = {
  country: 'BE',
  vat: [{ from: '2024-01-01', value: { standard: 2100, reduced: [1200, 600] } }],
  mileage: [
    { from: '2024-01-01', value: [...quarterly('0.4269'), ...annual('0.4280')] },
    { from: '2024-04-01', value: [...quarterly('0.4265'), ...annual('0.4280')] },
    { from: '2024-07-01', value: [...quarterly('0.4297'), ...annual('0.4415')] },
    { from: '2024-10-01', value: [...quarterly('0.4293'), ...annual('0.4415')] },
    { from: '2025-01-01', value: [...quarterly('0.4290'), ...annual('0.4415')] },
    { from: '2025-04-01', value: [...quarterly('0.4320'), ...annual('0.4415')] },
    { from: '2025-07-01', value: [...quarterly('0.4309'), ...annual('0.4449')] },
    { from: '2025-10-01', value: [...quarterly('0.4312'), ...annual('0.4449')] },
    { from: '2026-01-01', value: [...quarterly('0.4326'), ...annual('0.4449'), BICYCLE] },
    { from: '2026-04-01', value: [...quarterly('0.4571'), ...annual('0.4449'), BICYCLE] },
    { from: '2026-05-01', value: [...quarterly('0.4841'), ...annual('0.4449'), BICYCLE] },
    { from: '2026-06-01', value: [...quarterly('0.5055'), ...annual('0.4449'), BICYCLE] },
    { from: '2026-07-01', value: [...quarterly('0.4440'), ...annual('0.4761', '2027-06-30'), BICYCLE] },
    { from: '2026-10-01', value: [...quarterly('0.4452'), ...annual('0.4761', '2027-06-30'), BICYCLE] },
    { from: '2027-01-01', value: [...quarterly('0.4497', '2027-03-31'), ...annual('0.4761', '2027-06-30'), BICYCLE] },
  ],
  electricSupplementPercent: null,
  retentionYears: 7,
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
      url: 'https://www.bdo.be/getattachment/8a9ed28f-0c76-4b7e-8b9f-28604dbd1450/Fixed-business-expenses-TAX-07-2026-FR-(2).pdf?lang=fr-BE',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.partena-professional.be/sites/default/files/uploads/Infoflashes%20FR/Fiscale%20bedragen%202024%20FR.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.acerta.be/fr/inspiration/indexation-de-lindemnite-kilometrique-une-fois-par-trimestre-v2',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.partena-professional.be/sites/default/files/uploads/Infoflashes%20FR/Infoflash%20Fiscale%20bedragen%202025%20FR.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.securex.be/fr/lex4you/employeur/actualites/nouvelle-indemnite-kilometrique-avec-indexation-trimestrielle-a-partir-du-1er-octobre-2025',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.socialsecurity.be/employer/instructions/dmfa/fr/latest/instructions/salary/particularcases/expensesreimbursement.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.securex.be/fr/lex4you/employeur/actualites/nouvelle-indemnite-kilometrique-avec-indexation-trimestrielle-a-partir-du-1er-octobre-2026',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.partena-professional.be/sites/default/files/uploads/pdf/Infoflash%20Fiscale%20bedragen%202026%20-19%2002%202026%20FR%20.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.ejustice.just.fgov.be/mopdf/2026/12/18_2.pdf#page=288',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.cnc-cbn.be/fr/avis/conservation-des-livres-et-des-pieces-justificatives',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://blog.oeccbb.be/fr/article/circulaire-2026c31-relative-aux-modifications-apportees-au-delai-de-conservation-au-delai-de-prescription-en-cas-de-fraude-et-a-lobligation-de-notification-prealable-en-cas-dapplication-du-delai-de-prescription-en-cas-de-fraude/30286',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
