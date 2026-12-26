import { type EntryOptions, entriesOf, type ReviewedExpense } from '../src/index.ts'

export type ExpenseLine = ReviewedExpense['lines'][number]

export const OPTIONS: EntryOptions = {
  journal: 'NDF',
  journalName: 'Notes de frais',
  firstNumber: 1,
  employeesAccountName: 'Personnel - Rémunérations dues',
  currency: 'EUR',
}

/** A meal of 46.50 with 10% VAT included: 42.27 + 4.23. */
export const MEAL_LINE: ExpenseLine = {
  account: '625700',
  accountName: 'Réceptions',
  vatRate: 1000,
  net: 4227,
  vat: 423,
  vatAccount: '445660',
  vatAccountName: 'TVA déductible',
  project: 'P-12',
}

export const MEAL: ReviewedExpense = {
  id: 'exp-1',
  reportId: 'rep-1',
  date: '2026-11-03',
  reviewedOn: '2026-11-30',
  employee: { id: 'E042', name: 'Zoé Exemple', account: '421000' },
  text: 'Déjeuner client',
  receiptRef: 'R-0001',
  lines: [MEAL_LINE],
  original: null,
}

export function expense(changes: Partial<ReviewedExpense> = {}): ReviewedExpense {
  return { ...MEAL, ...changes }
}

export function entriesWith(changes: Partial<ReviewedExpense> = {}, options: Partial<EntryOptions> = {}) {
  return entriesOf([expense(changes)], { ...OPTIONS, ...options })
}

/** The same numbers at each run (mulberry32), so that a failure can be reproduced. */
export function seededRandom(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * below)
  }
}
