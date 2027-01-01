import { formatNumber, type TaxMode } from '@reimbear/core'
import { useEffect, useRef, useState } from 'react'
import { codeOf } from '../../../api/errors.ts'
import { highestRate } from '../../../expenses/highestRate.ts'
import { isOfPolicy } from '../../../expenses/policy/answer.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { type Expense, type Problem, type Problems, textOf } from './form.ts'
import { type Explained, explainedOf, type Reasons, saidOf } from './reasons.ts'
import { sendAlone } from './reportRoutes.ts'
import type { Draft } from './useDraft.ts'

/** The parts of the form in the order of the page, by the names under which the server says that they are missing. */
const ORDER = [
  'merchant',
  'merchantLatin',
  'spentOn',
  'country',
  'city',
  'nights',
  'meal',
  'fromCity',
  'toCity',
  'departsOn',
  'bookedOn',
  'amount',
  'currency',
  'companyAmount',
  'lines',
  'taxes',
  'tip',
  'categoryId',
  'attendees',
  'people',
  'receipt-required',
] as const
type Part = (typeof ORDER)[number]

/** What every expense needs. The server says the rest, once it has something. */
const FIRST: readonly Part[] = ['merchant', 'spentOn', 'amount', 'categoryId']

/** Each problem that is only one once the person says that they are done. */
const UNFINISHED: readonly string[] = [
  'twoAmounts',
  'yearUnclear',
  'linesUnfinished',
  'taxesUnfinished',
  'rateUnclear',
  'nightsUnclear',
]

/** The part where a refusal of the server is put right. */
const PLACES: Record<string, Part> = {
  DATE_IN_FUTURE: 'spentOn',
  UNKNOWN_COUNTRY: 'country',
  UNKNOWN_CURRENCY: 'currency',
  LINES_DO_NOT_ADD_UP: 'lines',
  UNKNOWN_CATEGORY: 'categoryId',
  UNKNOWN_CITY: 'city',
}

type SendingOptions = {
  id: string
  draft: Draft
  problems: Problems
  companyCurrency: string
  /** The country of the company. */
  home: string
  /** How the company writes down the taxes there, as far as this page knows, and how to ask again. */
  taxMode: TaxMode
  readWay: () => Promise<void>
  /** The draft report that the expense is in, or nothing. */
  heldIn: string
  /** The report that is chosen, or nothing to send the expense on its own. */
  target: string
  /** The expense is up to date in its report. */
  onSaved: () => void
}

/** Lets the expense go: on its own, or into a report. What keeps it here is said beside the field, which gets the focus. */
export function useSending(options: SendingOptions) {
  const { id, draft, problems, companyCurrency, home, taxMode, readWay, heldIn, target, onSaved } = options
  const { t } = useTranslation()
  const locale = useLocale()
  const { form, expense } = draft
  const [asked, setAsked] = useState<readonly string[] | null>(null)
  const [isSending, setSending] = useState(false)
  /** Why the expense was not sent. Once it is saved with something else, that no longer holds. */
  const [refused, setRefused] = useState<{ of: Expense; code: string } | null>(null)
  /** What stopped the expense when it was sent, about the expense as it was then. */
  const [stopped, setStopped] = useState<{ of: Expense; findings: Expense['findings'] } | null>(null)
  const [reasons, setReasons] = useState<Reasons>({})
  const [outcome, setOutcome] = useState<{ kind: 'sent' | 'added'; expense: Expense; reportId: string } | null>(null)

  const root = useRef<HTMLDivElement>(null)
  /** What gets the focus once the page is drawn. */
  const [aim, setAim] = useState<{ part: Part | 'policy' | 'booking' | 'status' } | null>(null)
  useEffect(() => {
    // While the expense is being sent its fields are out of reach.
    if (aim === null || isSending) return
    const placeOf = (part: string) => root.current?.querySelector<HTMLElement>(`[data-field="${part}"]`)
    // Those who were at the table are counted by their names.
    const place = placeOf(aim.part === 'people' ? 'attendees' : aim.part) ?? placeOf('status')
    const control =
      place?.querySelector<HTMLElement>('[data-asks]') ?? place?.querySelector<HTMLElement>('input, select, textarea')
    ;(control ?? place)?.focus()
  }, [aim, isSending])

  const all = stopped !== null && stopped.of === expense ? stopped.findings : (expense?.findings ?? [])
  // What the policy said of another category says nothing of this one, which the server is still to judge.
  const isJudged = expense?.categoryId === form.categoryId
  const findings = isJudged ? all : all.filter(({ kind }) => !isOfPolicy(kind))
  const toExplain = target === '' ? explainedOf(findings) : []
  /** What was typed here, or else what was said the last time. */
  const reasonFor = (kind: Explained, found = findings): string => reasons[kind] ?? saidOf(found, kind)

  function ask(missing: readonly string[], wrong: readonly string[] = []) {
    // Without what the card was charged, the published rate counts. That is missing only when the server says so.
    setAsked([...missing, ...wrong.filter((part) => part !== 'companyAmount')])
    const first = ORDER.find((part) => missing.includes(part) || wrong.includes(part))
    setAim({ part: first ?? 'status' })
  }

  /** Asks for what the server misses. Only once the company has rates does it miss the lines, which then have a place. */
  async function askForMissing(missing: readonly string[], wrong: readonly string[] = []) {
    if (missing.includes('lines') && taxMode === 'printed') await readWay()
    ask(missing, wrong)
  }

  async function leave(): Promise<void> {
    if (expense === null && !draft.isDirty()) return ask(FIRST)
    const saved = await draft.save()
    if (saved === null) return setAim({ part: 'status' })
    const wrong = Object.keys(problems)
    const isStaying = target !== '' && target === saved.reportId
    const missing = isStaying ? [] : saved.missing
    if (wrong.length + missing.length > 0) return askForMissing(missing, wrong)
    if (isStaying) return onSaved()
    if (target !== '') {
      const moved = await draft.save(target)
      if (moved === null) return setAim({ part: 'status' })
      draft.close()
      return setOutcome({ kind: 'added', expense: moved, reportId: target })
    }
    if (
      explainedOf(saved.findings).includes('receipt-required') &&
      !reasonFor('receipt-required', saved.findings).trim()
    ) {
      return ask(['receipt-required'])
    }
    // What was typed just now can be above a limit. Nobody was asked why yet, and the question is asked before it leaves.
    const isAsked = (found: Expense['findings']) => explainedOf(found).filter(isOfPolicy)
    const news = isAsked(saved.findings).find((kind) => !isAsked(findings).includes(kind))
    if (news) return setAim({ part: news === 'policy-booking' ? 'booking' : 'policy' })
    // On its own, it leaves the report that it waits in.
    const alone = heldIn === '' ? saved : await draft.save(null)
    if (alone === null) setAim({ part: 'status' })
    else await sendNow(alone)
  }

  async function sendNow(sent: Expense) {
    const explanations = explainedOf(sent.findings).flatMap((kind) => {
      const text = reasonFor(kind, sent.findings).trim()
      return text ? [{ expenseId: id, kind, text }] : []
    })
    const { data, error } = await sendAlone({ id, version: sent.version }, explanations, draft.headers)
    const result = data?.results[0]
    if (result && result.reportId !== null) {
      draft.close()
      setOutcome({ kind: 'sent', expense: sent, reportId: result.reportId })
      return
    }
    if (result?.code === 'EXPENSES_INCOMPLETE' && result.missing) return askForMissing(result.missing)
    if (result?.code === 'RULE_BLOCKS' && result.findings) {
      const found = result.findings.map(({ kind, level, rule, detail }) => ({
        ...{ kind, level, rule, otherExpenseId: null, explanation: null },
        ...(detail && { detail }),
      }))
      setStopped({ of: sent, findings: found })
    }
    setRefused({ of: sent, code: result ? (result.code ?? 'UNKNOWN') : codeOf(error) })
    setAim({ part: 'status' })
  }

  async function send() {
    if (isSending) return
    setSending(true)
    setRefused(null)
    setAsked(null)
    setAim(null)
    await leave()
    setSending(false)
  }

  /** The server misses the lines, and the form still has no place for them: the settings could not be read again. */
  const hasNoPlace = !isSending && taxMode === 'printed' && asked?.includes('lines') === true
  const refusal = refused?.of === expense ? (refused?.code ?? null) : null
  const code = draft.state === 'failed' ? draft.code : (refusal ?? (hasNoPlace ? 'TAXES_IN_WRONG_PLACE' : null))

  function isEmpty(part: string): boolean {
    if (part === 'city') return form.city.trim() === ''
    if (part === 'nights' || part === 'meal') return form[part] === null
    if (part === 'people') return form.attendees.length === 0
    if (part === 'merchant') return textOf(form.merchant) === null
    if (part === 'companyAmount') return form.charged === null
    if (part === 'attendees') return form.attendees.length === 0
    if (part === 'spentOn' || part === 'country' || part === 'currency' || part === 'categoryId') return !form[part]
    return part === 'amount' ? !form.amount : true
  }

  /** What is wrong with a part of the form, or with what is missing in it. */
  const error = (part: Exclude<Part, 'receipt-required'>): string | undefined => {
    const problem = (problems as Partial<Record<Part, Problem>>)[part]
    if (problem && (asked !== null || !UNFINISHED.includes(problem)))
      return t(`expenses.form.problems.${problem}`, {
        example: formatNumber(8.25, locale),
        most: writePercent(highestRate(home), locale),
      })
    if (part === 'merchantLatin' || part === 'taxes' || part === 'tip') return undefined
    // The booking is never needed to send an expense.
    if (part === 'fromCity' || part === 'toCity' || part === 'departsOn' || part === 'bookedOn') return undefined
    if (part === 'city' && asked?.includes(part) && !isEmpty(part) && expense?.missing.includes(part))
      return form.city === expense.city ? t('policy.form.ask.cityElsewhere', { city: form.city }) : undefined
    // What is missing in the lines is there as soon as they fit, and the server has them.
    if (part === 'lines' && !expense?.missing.includes('lines')) return undefined
    if (!asked?.includes(part) || !isEmpty(part)) return undefined
    if (part === 'companyAmount') return t('expenses.form.problems.notConverted', { currency: companyCurrency })
    return t(`refusals.missing.${part}`, { none: writePercent(0, locale) })
  }

  return {
    root,
    send,
    isSending,
    findings,
    toExplain,
    reasonFor: (kind: Explained) => reasonFor(kind),
    /** Whether a reason was typed. It leaves with the expense, and is kept nowhere before that. */
    hasReasons: explainedOf(findings).some((kind) => {
      const typed = reasons[kind]?.trim()
      return typed && typed !== saidOf(findings, kind)
    }),
    explain: (kind: Explained, text: string) => setReasons((now) => ({ ...now, [kind]: text })),
    reasonError:
      asked?.includes('receipt-required') && !reasonFor('receipt-required').trim()
        ? t('expenses.form.problems.receiptLost')
        : undefined,
    error,
    /** Why the last request failed, and the part of the form that it is about, if it is about one. */
    failure: code === null ? null : { code, part: PLACES[code] ?? null },
    outcome,
  }
}

export type ErrorOf = ReturnType<typeof useSending>['error']
