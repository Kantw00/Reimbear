import { readTab, writeTab } from './tab-storage.ts'

/** Whose page it was, and in which company. */
export type Owner = { userId: string; companyId: string }

/** As long as the sign-in that the server asks for counts as a recent one. */
const LASTS = 10 * 60_000

const nameOf = (what: string) => `reimbear.after-sign-in.${what}`

/**
 * Keeps something of a page in this tab, for a person who has to sign in once more and comes back to it. What is kept
 * can be read by whoever sits at the computer: never the number of an account, nor a password.
 */
export function keepForReturn(what: string, owner: Owner, value: unknown): void {
  writeTab(nameOf(what), JSON.stringify({ ...owner, at: Date.now(), value }))
}

/** What the same person left there in the same company, up to ten minutes ago. Whoever asks, it is gone afterwards. */
export function takeAfterReturn<Value>(what: string, { userId, companyId }: Owner): Value | null {
  const stored = readTab(nameOf(what))
  if (stored === null) return null
  writeTab(nameOf(what), null)
  // Only this module writes it.
  const kept = JSON.parse(stored) as Owner & { at: number; value: Value }
  const isTheirs = kept.userId === userId && kept.companyId === companyId
  return isTheirs && Date.now() - kept.at <= LASTS ? kept.value : null
}
