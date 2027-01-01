import type { paths } from '@reimbear/api-types'
import type { CsvFormat } from '@reimbear/exports'
import { emptiedOf, isBlank, lacksAccount, lacksVatAccount, notValidIn } from '../configure/accounts.ts'
import { orNull } from '../configure/format.ts'
import type { AccountingSettings, Category } from '../configure/types.ts'

// What the accountant typed and nobody saved lies over what the server holds. Only the difference is ever sent, so that
// a field that a colleague changed meanwhile is not written back.

/** The settings that are typed as texts. */
export const TEXTS = ['employeesAccount', 'employeesAccountName', 'journal', 'journalName', 'siren'] as const
export type TextName = (typeof TEXTS)[number]

/** Without these, no export starts. */
export const NEEDED = ['employeesAccount', 'employeesAccountName', 'journal', 'journalName'] as const
export type NeededName = (typeof NEEDED)[number]

/** The line of a category, as texts. The name of a VAT account belongs to its number, and is not typed on each line. */
export type Row = { account: string; accountName: string; vatAccount: string; share: string }

export type Edits = {
  texts: Partial<Record<TextName, string>>
  vatRegistered?: boolean
  format?: CsvFormat
  rows: Record<string, Partial<Row>>
  /** By the number of the account. */
  vatNames: Record<string, string>
}

export const NO_EDITS: Edits = { texts: {}, rows: {}, vatNames: {} }

/** The page as it stands: what is stored, under what was typed. */
export type Draft = {
  texts: Record<TextName, string>
  vatRegistered: boolean
  /** The taxes are kept as printed: nothing is claimed back, whatever is stored beside it. */
  asPrinted: boolean
  /** Null while the company keeps the habit of its country. */
  format: CsvFormat | null
  /**
   * Those in use, then the archived ones: an expense that was sent before can still have to be booked. `vatName` is what
   * the category itself would be booked with: it can lack the name that another one has.
   */
  rows: (Row & { id: string; name: string; vatName: string; archived: boolean })[]
  /** The first name found for each number. */
  vatNames: Record<string, string>
}

export function draftOf(settings: AccountingSettings, categories: readonly Category[], edits: Edits): Draft {
  const texts = Object.fromEntries(
    TEXTS.map((name) => [name, edits.texts[name] ?? settings[name] ?? '']),
  ) as Draft['texts']
  const stored: Record<string, string> = {}
  for (const { vatAccount, vatAccountName } of categories) {
    if (vatAccount && vatAccountName && stored[vatAccount] === undefined) stored[vatAccount] = vatAccountName
  }
  const vatNames = { ...stored, ...edits.vatNames }
  const vatNameOf = ({ id, vatAccountName }: Category, account: string) => {
    const isTyped = edits.vatNames[account] !== undefined || edits.rows[id]?.vatAccount !== undefined
    return (isTyped ? vatNames[account] : vatAccountName) ?? ''
  }
  return {
    texts,
    vatRegistered: edits.vatRegistered ?? settings.vatRegistered,
    asPrinted: settings.taxMode === 'printed',
    // The server checked the format when it was saved.
    format: edits.format ?? (settings.exportFormat as CsvFormat | null | undefined) ?? null,
    rows: categories
      .toSorted((a, b) => Number(a.archived) - Number(b.archived))
      .map((category) => {
        const row = {
          account: category.account ?? '',
          accountName: category.accountName ?? '',
          vatAccount: category.vatAccount ?? '',
          share: String(category.vatRecoveryPercent ?? 100),
          ...edits.rows[category.id],
        }
        const { id, name, archived } = category
        return { ...row, id, name, archived, vatName: vatNameOf(category, row.vatAccount.trim()) }
      }),
    vatNames,
  }
}

/** Whether any tax is claimed back. */
export const claimsBack = ({ vatRegistered, asPrinted }: Draft) => vatRegistered && !asPrinted

/** The number of a share, or null when what was typed is none. */
export function shareOf({ share }: Pick<Row, 'share'>): number | null {
  return /^\d{1,3}$/.test(share.trim()) && Number(share) <= 100 ? Number(share) : null
}

/** The categories that lack the VAT account, or the name that it has elsewhere. */
export const withoutVat = ({ rows, vatNames }: Draft, account: string) =>
  rows.filter(
    ({ vatAccount, vatName }) =>
      isBlank(vatAccount) || (vatAccount.trim() === account && isBlank(vatName) && !isBlank(vatNames[account] ?? '')),
  )

/** What stops an export or a review later. It can be saved as it is. */
export function missingIn(draft: Draft) {
  const withoutAccount = draft.rows.filter(lacksAccount)
  return {
    needed: NEEDED.filter((name) => isBlank(draft.texts[name])),
    withoutAccount,
    // A category without any account is already named above the list.
    withoutVatAccount: draft.rows.filter(
      (row) =>
        !withoutAccount.includes(row) &&
        lacksVatAccount({ ...row, vatAccountName: row.vatName }, shareOf(row) ?? 0, claimsBack(draft)),
    ),
  }
}

/** The accounts that a company of this country cannot use. */
export function invalidIn({ rows, texts }: Draft, country: string): string[] {
  return notValidIn(country, [
    ...rows.flatMap(({ account, vatAccount }) => [account, vatAccount]),
    texts.employeesAccount,
  ])
}

export const readSiren = (text: string) => text.replace(/\s/g, '')

/** What must be corrected before anything is saved. */
export function wrongIn(draft: Draft, saved: Draft) {
  const accountWas = new Map(saved.rows.map((row) => [row.id, row]))
  const siren = readSiren(draft.texts.siren)
  return {
    emptied: draft.rows.filter((row) => emptiedOf(accountWas.get(row.id) ?? {}, row).length > 0),
    shares: draft.rows.filter((row) => shareOf(row) === null),
    /** Once these are set, an export relies on them. */
    cleared: NEEDED.filter((name) => saved.texts[name] !== '' && isBlank(draft.texts[name])),
    siren: siren !== '' && !/^\d{9}$/.test(siren),
  }
}

export type Wrong = ReturnType<typeof wrongIn>

export const NOTHING_WRONG: Wrong = { emptied: [], shares: [], cleared: [], siren: false }

export const isAnyWrong = ({ emptied, shares, cleared, siren }: Wrong) =>
  emptied.length > 0 || shares.length > 0 || cleared.length > 0 || siren

type SettingsChange = paths['/api/accounting-settings']['patch']['requestBody']['content']['application/json']
type CategoryChange = paths['/api/categories/{id}']['patch']['requestBody']['content']['application/json']

/** What has to be sent: the settings that differ, or null, and each category that does. */
export function changesIn(
  draft: Draft,
  settings: AccountingSettings,
  categories: readonly Category[],
): { settings: SettingsChange | null; categories: { id: string; name: string; body: CategoryChange }[] } {
  const wanted: SettingsChange = {
    ...Object.fromEntries(NEEDED.map((name) => [name, orNull(draft.texts[name])])),
    siren: orNull(readSiren(draft.texts.siren)),
    vatRegistered: draft.vatRegistered,
    ...(draft.format && { exportFormat: { ...draft.format, columns: [...draft.format.columns] } }),
  }
  const settingsChange = differing(wanted, settings)
  return {
    settings: Object.keys(settingsChange).length === 0 ? null : settingsChange,
    categories: draft.rows.flatMap((row) => {
      const stored = categories.find(({ id }) => id === row.id)
      if (stored === undefined) return []
      const vatAccount = orNull(row.vatAccount)
      const body = differing<CategoryChange>(
        {
          account: orNull(row.account),
          accountName: orNull(row.accountName),
          vatAccount,
          vatAccountName: vatAccount && orNull(row.vatName),
          vatRecoveryPercent: shareOf(row) ?? stored.vatRecoveryPercent ?? 100,
        },
        stored,
      )
      return Object.keys(body).length === 0 ? [] : [{ id: row.id, name: row.name, body }]
    }),
  }
}

/** Only what differs from what is stored. A field that is not there counts as null. */
function differing<Change extends object>(wanted: Change, stored: object): Change {
  const before = stored as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(wanted).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key] ?? null)),
  ) as Change
}
