import type { paths } from '@reimbear/api-types'

type Given<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } }
}
  ? Body
  : never

export type Member = Given<'/api/members'>['members'][number]
/** The team is named once the server knows teams. */
export type Invitation = Given<'/api/invitations'>['invitations'][number] & { teamId?: string | null }
export type CompanyDetails = Given<'/api/companies/current'>
export type Provider = Given<'/api/sso/providers'>['providers'][number]
export type Domain = Provider['domains'][number]
export type Certificate = NonNullable<Provider['saml']>['certificates'][number]
export type AuditEvent = Given<'/api/audit-events'>['events'][number]
export type OwnSession = Given<'/api/account/sessions'>['sessions'][number]
export type Retention = Given<'/api/privacy/retention'>
export type Leaver = Retention['leavers'][number]
export type AccountingSettings = Given<'/api/accounting-settings'>
