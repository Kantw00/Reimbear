import type { RegionalLocale } from '@reimbear/core'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import type { TypedAmount } from '../../../expenses/index.ts'
import { typedAmount } from '../configure/format.ts'
import type { LevelOrOff } from '../configure/LevelChoice.tsx'
import type { SpendingRule } from '../configure/types.ts'

/** The rules that look at every expense. A company has at most one of each kind. */
export const KINDS = ['receipt-required', 'max-delay', 'duplicate'] as const
export type RuleKind = (typeof KINDS)[number]

/**
 * The rules as they are on the page. The two numbers are what the administrator typed. `meant` is what the text of the
 * amount means: in a currency with three decimals, `1.284` alone does not say it.
 */
export type RuleDraft = { levels: Record<RuleKind, LevelOrOff>; amount: string; meant: TypedAmount; days: string }

/** What the administrator changed of them. The rest follows the server, also when it is read again. */
export type RuleChanges = {
  levels?: Partial<RuleDraft['levels']>
  amount?: string
  meant?: TypedAmount
  days?: string
}

export const withChanges = (saved: RuleDraft, { levels, ...typed }: RuleChanges): RuleDraft => ({
  ...saved,
  ...typed,
  levels: { ...saved.levels, ...levels },
})

type Context = { currency: string; locale: RegionalLocale }

/** What a rule that is off starts from when someone puts it on. */
const USUAL = { amount: 0, days: 90 }

const ruleOf = (rules: readonly SpendingRule[], kind: RuleKind) => rules.find((rule) => rule.kind === kind)

export function draftOf(rules: readonly SpendingRule[], { currency, locale }: Context): RuleDraft {
  const levelOf = (kind: RuleKind) => ruleOf(rules, kind)?.level ?? 'off'
  const above = ruleOf(rules, 'receipt-required')?.amount ?? USUAL.amount
  return {
    levels: {
      'receipt-required': levelOf('receipt-required'),
      'max-delay': levelOf('max-delay'),
      duplicate: levelOf('duplicate'),
    },
    amount: typedAmount(above, currency, locale),
    meant: above,
    days: String(ruleOf(rules, 'max-delay')?.days ?? USUAL.days),
  }
}

/** The amount that was typed, or null while it is none or can be two. */
export const amountIn = ({ meant }: RuleDraft): number | null => (typeof meant === 'number' ? meant : null)

export function readDays({ days }: RuleDraft): number | null {
  const read = /^\d{1,3}$/.test(days.trim()) ? Number(days) : 0
  return read >= 1 && read <= 366 ? read : null
}

/** The rules that hold a number that is none. One that is off is not looked at. */
export function wrongIn(draft: RuleDraft): RuleKind[] {
  const isWrong: Record<RuleKind, boolean> = {
    'receipt-required': amountIn(draft) === null,
    'max-delay': readDays(draft) === null,
    duplicate: false,
  }
  return KINDS.filter((kind) => isWrong[kind] && draft.levels[kind] !== 'off')
}

/** The rules that the draft changes. What was typed for a rule that stays off changes nothing. */
export function changedIn(draft: RuleDraft, saved: RuleDraft): RuleKind[] {
  const typed: Record<RuleKind, (from: RuleDraft) => string> = {
    'receipt-required': ({ amount }) => amount,
    'max-delay': ({ days }) => days,
    duplicate: () => '',
  }
  return KINDS.filter(
    (kind) =>
      draft.levels[kind] !== saved.levels[kind] ||
      (draft.levels[kind] !== 'off' && typed[kind](draft) !== typed[kind](saved)),
  )
}

/** The codes that say that somebody else changed a rule since it was read: also that it is there now, or gone. */
export const OVERTAKEN = ['CHANGED_MEANWHILE', 'RULE_EXISTS', 'NOT_FOUND']

/** A rule that could not be saved: the code, the rules as they were sent, and what the administrator had changed. */
export type RefusedRule = { kind: RuleKind; code: string; sent: RuleDraft; changes: RuleChanges }

/**
 * The changes, with all that was sent for a rule that somebody else changed first, where the changes alone would say
 * something else beside the rule as it is now: it is off, so that a number changes nothing and a level has lost its
 * number, or it has the changed part already and differs in another one.
 */
export function keepSent(changes: RuleChanges, refused: readonly RefusedRule[], saved: RuleDraft): RuleChanges {
  let kept = changes
  for (const { kind, code, sent, changes: changedThen } of refused) {
    const isOff = saved.levels[kind] === 'off'
    const isLost = isOff || !changedIn(withChanges(saved, changedThen), saved).includes(kind)
    if (!OVERTAKEN.includes(code) || !isLost) continue
    kept = {
      ...(kind === 'receipt-required' && { amount: sent.amount, meant: sent.meant }),
      ...(kind === 'max-delay' && { days: sent.days }),
      ...kept,
      levels: { [kind]: sent.levels[kind], ...kept.levels },
    }
  }
  return kept
}

/** What a person read of a rule, which the server compares before it changes it. */
export const seenOf = ({ amount, days, level }: SpendingRule) => ({
  ...(amount !== null && { expectedAmount: amount }),
  ...(days !== null && { expectedDays: days }),
  expectedLevel: level,
})

/** Removes a rule that is still what the person read. Gives the code of a refusal. */
export async function removeRule(rule: SpendingRule): Promise<string | null> {
  const params = { path: { id: rule.id }, query: seenOf(rule) }
  const { error } = await api.DELETE('/api/rules/{id}', { params })
  // Gone already is what was asked for.
  return error && codeOf(error) !== 'NOT_FOUND' ? codeOf(error) : null
}

/** Days after which an expense that comes late is likely to be blocked by a slip of the keyboard. */
const FEW_DAYS = 7

/** The few days after which nobody could send an expense any more, by what the draft changes. Null for no such rule. */
export function fewDaysIn(draft: RuleDraft, changed: readonly RuleKind[]): number | null {
  const days = readDays(draft)
  const isBlocked = changed.includes('max-delay') && draft.levels['max-delay'] === 'block'
  return isBlocked && days !== null && days <= FEW_DAYS ? days : null
}

/** Writes one rule as the draft has it. `newId` is for a rule that is not there yet. Gives the code of a refusal. */
export async function saveRule(
  kind: RuleKind,
  draft: RuleDraft,
  { rules, newId }: { rules: readonly SpendingRule[]; newId: string },
): Promise<string | null> {
  const saved = ruleOf(rules, kind)
  const level = draft.levels[kind]
  if (level === 'off') {
    return saved === undefined ? null : removeRule(saved)
  }
  const number =
    kind === 'receipt-required'
      ? { kind, amount: amountIn(draft) ?? 0 }
      : kind === 'max-delay'
        ? { kind, days: readDays(draft) ?? 0 }
        : { kind }
  const { kind: _, ...values } = { ...number, level }
  if (saved === undefined) {
    const { error, response } = await api.POST('/api/rules', { body: { id: newId, level, ...number } })
    if (error) return codeOf(error)
    if (response.status !== 200) return null
    // 200 instead of 201: the answer to an earlier try was lost, and the server kept what that one said.
    return changeRule(newId, values)
  }
  const keys = (['amount', 'days', 'level'] as const).filter((key) => key in values)
  const known: Partial<SpendingRule> = values
  const changes = Object.fromEntries(keys.filter((key) => known[key] !== saved[key]).map((key) => [key, known[key]]))
  return changeRule(saved.id, changes, saved)
}

/** What can be changed of a rule. */
export type RuleValues = { amount?: number; days?: number; level?: 'warn' | 'block' }

/** Changes a rule. With `seen`, only if it is still what the person read. Gives the code of a refusal. */
export async function changeRule(id: string, values: RuleValues, seen?: SpendingRule): Promise<string | null> {
  if (Object.keys(values).length === 0) return null
  const body = { ...values, ...(seen && seenOf(seen)) }
  const { error } = await api.PATCH('/api/rules/{id}', { params: { path: { id } }, body })
  return error ? codeOf(error) : null
}
