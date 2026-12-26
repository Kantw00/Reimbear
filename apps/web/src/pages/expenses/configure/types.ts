import type { paths } from '@reimbear/api-types'

// What the pages of the settings read, as the API describes it.

type AnswerOf<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } }
}
  ? Body
  : never

export type AccountingSettings = AnswerOf<'/api/accounting-settings'>
export type Category = AnswerOf<'/api/categories'>['categories'][number]
export type Project = AnswerOf<'/api/projects'>['projects'][number]
export type SpendingRule = AnswerOf<'/api/rules'>['rules'][number]
export type VatRates = AnswerOf<'/api/vat-rates'>
export type OwnVatRate = VatRates['own'][number]
export type MileageRates = AnswerOf<'/api/mileage/rates'>
export type ListedRate = MileageRates['rates'][number]
export type RateChange = MileageRates['changes'][number]
export type OfficialOption = MileageRates['country']['options'][number]
export type VehicleKind = ListedRate['vehicleKind']
export type RuleSource = AccountingSettings['countryRules']['sources'][number]
