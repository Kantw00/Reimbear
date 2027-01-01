import { type AnyCountry, can, DISTANCE_UNITS, TAX_MODES } from '@reimbear/core'
import { retentionYears, rulesOf } from '@reimbear/countries'
import { and, eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { TOLD_TO_OTHERS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { accountingSettings, expense, memberView, receipt, report, reportSubmission } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import type { AccountingSettings } from '../reports/shapes.ts'
import { changeSettings, differences, tellApprovalRulesChanged } from './change.ts'
import { exportFormatSchema, readExportFormat, type SentFormat } from './export-format.ts'
import { amount, answer, closed, flag, listOf, nullable, optionalLine, seesAccounts, text } from './schemas.ts'
import { accountingOf, inForce } from './service.ts'

const ACCOUNT_LENGTH = 50
const NAME_LENGTH = 100

type Body = Partial<{
  secondApprovalAbove: number | null
  secondApproverId: string | null
  retentionYears: number
  vatRegistered: boolean
  employeesAccount: string | null
  employeesAccountName: string | null
  journal: string | null
  journalName: string | null
  exportFormat: SentFormat | null
  siren: string | null
}>

/** The fields that an administrator decides on. The others are the accountant's. */
const ADMIN_FIELDS: ReadonlySet<string> = new Set([
  'secondApprovalAbove',
  'secondApproverId',
  'retentionYears',
] satisfies (keyof Body)[])

const body = {
  ...closed({
    secondApprovalAbove: nullable(amount),
    secondApproverId: nullable(uuid),
    retentionYears: { type: 'integer', minimum: 1, maximum: 30 },
    vatRegistered: flag,
    employeesAccount: nullable(text),
    employeesAccountName: nullable(text),
    journal: nullable(text),
    journalName: nullable(text),
    exportFormat: nullable(exportFormatSchema),
    siren: nullable({ type: 'string', pattern: '^[0-9]{9}$' }),
  }),
  minProperties: 1,
}

const settingsAnswer = answer(
  {
    country: text,
    currency: text,
    timeZone: { ...text, description: 'It decides which day it is for the company' },
    distanceUnit: { type: 'string', enum: DISTANCE_UNITS },
    taxMode: {
      ...{ type: 'string', enum: TAX_MODES },
      description:
        'How the taxes at home are written down: one on each line by its rate, or as the receipt prints them',
    },
    vatRegistered: flag,
    retentionYears: {
      ...nullable({ type: 'integer' }),
      description: 'Null when neither the company nor the rules of its country say a period: nothing is erased then',
    },
    secondApprovalAbove: nullable({ type: 'integer' }),
    secondApproverId: nullable(text),
    countryRules: answer({
      checked: flag,
      // The shortest period that a company of this country can choose. Null where we have no rules: any is taken.
      retentionYears: nullable({ type: 'integer' }),
      sources: listOf(answer({ topic: text, url: text, readOn: text, confirmed: flag })),
    }),
  },
  {
    employeesAccount: nullable(text),
    employeesAccountName: nullable(text),
    journal: nullable(text),
    journalName: nullable(text),
    exportFormat: {},
    siren: nullable(text),
  },
)

export function accountingRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/accounting-settings',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Reads the accounting settings of the company, and what is known of its country',
        response: { 200: settingsAnswer },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const settings = await withCompany(deps.db, member.companyId, (tx) => accountingOf(tx, deps, member.companyId))
      return shown(settings, seesAccounts(member))
    },
  )

  app.patch<{ Body: Body }>(
    '/api/accounting-settings',
    {
      config: { access: 'member', personLimit: TOLD_TO_OTHERS },
      schema: {
        summary: 'Changes the approval and the retention, as an administrator, or the accounting, as an accountant',
        body,
        response: {
          200: settingsAnswer,
          403: refusal('FORBIDDEN'),
          422: refusal('APPROVER_NOT_ALLOWED', 'RETENTION_TOO_SHORT'),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const sent = request.body
      const approval = { secondApprovalAbove: sent.secondApprovalAbove, secondApproverId: sent.secondApproverId }
      const retention = { retentionYears: sent.retentionYears }
      const accounts = {
        vatRegistered: sent.vatRegistered,
        employeesAccount: optionalLine(sent.employeesAccount, ACCOUNT_LENGTH),
        employeesAccountName: optionalLine(sent.employeesAccountName, NAME_LENGTH),
        journal: optionalLine(sent.journal, ACCOUNT_LENGTH),
        journalName: optionalLine(sent.journalName, NAME_LENGTH),
        exportFormat: sent.exportFormat ? readExportFormat(sent.exportFormat) : sent.exportFormat,
        siren: sent.siren,
      }
      const needed = new Set(
        Object.keys(sent).map((field) => (ADMIN_FIELDS.has(field) ? 'settings.manage' : 'report.review')),
      )

      return changeSettings(
        deps,
        member,
        (may) => [...needed].every(may),
        async (tx, { stored, company }) => {
          const changes = [
            { area: 'approval', change: differences(stored, approval) },
            { area: 'retention', change: differences(stored, retention) },
            { area: 'accounts', change: differences(stored, accounts) },
          ] as const
          const [approvalChange, retentionChange, accountsChange] = changes.map(({ change }) => change?.after)

          if (approvalChange?.secondApproverId)
            await requireApprover(tx, member.companyId, approvalChange.secondApproverId)
          const years = retentionChange?.retentionYears
          if (years != null && years < (retentionYears(company.country) ?? 0))
            throw new ApiError(422, 'RETENTION_TOO_SHORT')

          const after = { ...approvalChange, ...retentionChange, ...accountsChange }
          if (Object.keys(after).length > 0) {
            await tx
              .update(accountingSettings)
              .set({ ...after, updatedAt: new Date() })
              .where(eq(accountingSettings.companyId, member.companyId))
          }
          const settings = inForce({ ...stored, ...after }, company)
          // Without a period until now, no receipt has a last day. Each gets one with the first period.
          const yearsBefore = inForce(stored, company).retentionYears ?? 0
          if (settings.retentionYears !== null && settings.retentionYears > yearsBefore) {
            await keepLonger(tx, member.companyId, settings.retentionYears)
          }
          if (approvalChange) await tellApprovalRulesChanged(tx, deps, member)
          for (const { area, change } of changes) {
            if (change) {
              await recordSettingChange(tx, deps, {
                companyId: member.companyId,
                actorId: member.userId,
                area,
                ...change,
              })
            }
          }
          return shown(settings, seesAccounts(member))
        },
      )
    },
  )
}

function shown(settings: AccountingSettings, withAccounts: boolean) {
  const { country, currency, timeZone, distanceUnit, taxMode } = settings
  const { vatRegistered, retentionYears, secondApprovalAbove, secondApproverId } = settings
  const { employeesAccount, employeesAccountName, journal, journalName, exportFormat, siren } = settings
  return {
    country,
    currency,
    timeZone,
    distanceUnit,
    taxMode,
    vatRegistered,
    retentionYears,
    secondApprovalAbove,
    secondApproverId,
    countryRules: countryRules(country),
    ...(withAccounts && { employeesAccount, employeesAccountName, journal, journalName, exportFormat, siren }),
  }
}

function countryRules(country: AnyCountry) {
  const { checked, sources } = rulesOf(country)
  return { checked, retentionYears: retentionYears(country), sources }
}

/** The second approver is someone of the company who can approve now. Whether they still can is asked at each report. */
async function requireApprover(tx: Tx, companyId: string, userId: string): Promise<void> {
  const [person] = await tx
    .select({ roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, userId), eq(memberView.active, true)))
  if (!person || !can(person.roles, 'report.approve')) throw new ApiError(422, 'APPROVER_NOT_ALLOWED')
}

/**
 * Moves the end of the period of every receipt that was submitted, never to an earlier day. The period is counted from
 * the end of the year of the last submission, or of the review when that came later. It is calculated again from there:
 * adding to the day that is stored would add twice after a period that went down and up.
 *
 * `lockedAt` is only the first submission. The last one is found in what was sent, because a receipt can have been sent
 * again and then left its expense, and without a period no day was written down for it then.
 */
async function keepLonger(tx: Tx, companyId: string, retentionYears: number): Promise<void> {
  const sent = tx.$with('sent').as(
    tx
      .select({
        receiptId: sql<string>`(each.expense #>> '{row,receiptId}')::uuid`.as('receipt_id'),
        at: sql<Date>`max(${reportSubmission.at})`.as('last_sent_at'),
      })
      .from(reportSubmission)
      .crossJoin(sql`jsonb_array_elements(${reportSubmission.content} -> 'expenses') as each (expense)`)
      .where(eq(reportSubmission.companyId, companyId))
      .groupBy(sql`1`),
  )
  // The zone in which the erasure counts the same year.
  const timeZone = sql`(select time_zone from app.retention_rule where company_id = ${companyId})`
  const started = sql`greatest(${receipt.lockedAt}, max(${sent.at}), max(${report.reviewedAt})) at time zone ${timeZone}`
  const kept = tx
    .with(sent)
    .select({
      id: receipt.id,
      until: sql<string>`make_date(extract(year from ${started})::integer + ${retentionYears}::integer, 12, 31)`.as(
        'until',
      ),
    })
    .from(receipt)
    .leftJoin(sent, eq(sent.receiptId, receipt.id))
    .leftJoin(expense, and(eq(expense.companyId, receipt.companyId), eq(expense.receiptId, receipt.id)))
    .leftJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
    .where(and(eq(receipt.companyId, companyId), sql`${receipt.lockedAt} is not null`))
    .groupBy(receipt.companyId, receipt.id)
    .as('kept')
  await tx
    .update(receipt)
    .set({ retainUntil: sql`${kept.until}` })
    .from(kept)
    .where(
      and(
        eq(receipt.companyId, companyId),
        eq(receipt.id, kept.id),
        sql`(${receipt.retainUntil} is null or ${receipt.retainUntil} < ${kept.until})`,
      ),
    )
}
