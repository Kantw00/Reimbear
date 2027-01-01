import { isFrenchAccount } from '@reimbear/exports'

// What the review and the exports ask of the accounts of a category, for each page where they are typed or listed.

type Text = string | null | undefined
type ExpenseAccount = { account?: Text; accountName?: Text }
type VatAccount = { vatAccount?: Text; vatAccountName?: Text }

export const isBlank = (text: Text) => !text?.trim()

/** The review stops at an expense whose account has no number or no name. */
export const lacksAccount = ({ account, accountName }: ExpenseAccount) => isBlank(account) || isBlank(accountName)

/** The same for the account of the VAT, where some is claimed back. `share` is in percent. */
export const lacksVatAccount = ({ vatAccount, vatAccountName }: VatAccount, share: number, isRegistered: boolean) =>
  isRegistered && share > 0 && (isBlank(vatAccount) || isBlank(vatAccountName))

/** An account that expenses may use already can be replaced, but not left empty. Gives what was emptied of it. */
export function emptiedOf(was: ExpenseAccount, now: ExpenseAccount): (keyof ExpenseAccount)[] {
  return (['account', 'accountName'] as const).filter((field) => !isBlank(was[field]) && isBlank(now[field]))
}

/** Whether a company can have a FEC, the French file of the entries. It holds amounts in euros only. */
export const hasFec = (country: string, currency: string) => country === 'FR' && currency === 'EUR'

/** The accounts that a company of this country cannot use, each once. */
export function notValidIn(country: string, accounts: readonly Text[]): string[] {
  if (country !== 'FR') return []
  return [...new Set(accounts.map((account) => account?.trim() ?? ''))].filter(
    (account) => account !== '' && !isFrenchAccount(account),
  )
}
