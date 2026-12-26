import { type RefObject, useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { tellReviewChanged } from '../../../app/slots/useReviewWaiting.ts'
import { useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { type Change, type Expense, groupsOf } from './reviewData.ts'
import { createSeen, NOT_ALL_SEEN } from './seen.ts'
import { useCorrections } from './useCorrections.ts'

type Result = { id: string; code: string | null }

type ReviewActionsOptions = {
  /** The expenses of the page, as the server gave them. */
  page: readonly Expense[] | undefined
  /** Loads the page again. */
  reload: () => Promise<void>
  nameOf: (expense: Expense) => string
  /** Whether the reports of the page are still to review. */
  editable: boolean
  table: RefObject<HTMLElement | null>
  /** Puts the focus into the table, or near it when nothing is left of it. */
  onDone: () => void
}

/** What an accountant does with the page: corrects its expenses, chooses reports, completes them or sends them back. */
export function useReviewActions({ page, reload, nameOf, editable, table, onDone }: ReviewActionsOptions) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [isBusy, setBusy] = useState(false)
  /** Why a report is still here, by its id, after it was to be completed or sent back. */
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(new Map())

  const [seen] = useState(createSeen)
  // Only what is drawn was seen.
  useEffect(() => seen.show(page ?? []), [seen, page])

  async function onRefused(expense: Expense, code: string) {
    const isChanged = code === 'CHANGED_MEANWHILE'
    const isGone = code === 'REPORT_NOT_APPROVED' || code === 'NOT_FOUND'
    // What is on the page is out of date. The person sees what is there now before they change anything again.
    if (isChanged || isGone) await reload()
    toast.show({
      kind: isChanged ? 'warning' : 'danger',
      title: t('accounting.review.notSaved'),
      message: isChanged
        ? t('accounting.review.lineChanged', { name: nameOf(expense) })
        : errorText(isGone ? 'REPORT_NOT_APPROVED' : code),
    })
  }
  const corrections = useCorrections({
    seen,
    onRefused,
    onOvertaken: async ({ report }) => {
      await reload()
      toast.show({
        kind: 'warning',
        title: t('accounting.review.overtaken'),
        message: t('accounting.review.overtakenText', { name: report.title }),
      })
    },
    onDropped: (expense) =>
      toast.show({
        kind: 'warning',
        title: t('accounting.review.notSaved'),
        message: t('accounting.review.notSent', { name: nameOf(expense) }),
      }),
  })

  const groups = groupsOf(page ?? [], corrections.corrected)
  const chosen = groups.filter(({ report }) => ticked.has(report.id))

  // The button that did something is gone or closed afterwards. The page is drawn before the focus moves on.
  const [turns, setTurns] = useState(0)
  const moveOn = useRef(onDone)
  useEffect(() => {
    moveOn.current = onDone
  })
  useEffect(() => {
    if (turns > 0) moveOn.current()
  }, [turns])

  async function renew() {
    await reload()
    tellReviewChanged()
  }
  const moveFocus = () => setTurns((now) => now + 1)

  /** Loads what is left, and says what became of each report. One that was refused stays chosen. */
  async function finish(results: readonly Result[], words: { title: string; message: string }) {
    const refused = results.flatMap(({ id, code }) => (code === null ? [] : [[id, code] as const]))
    await renew()
    setRefusals(new Map(refused))
    setTicked(new Set(refused.map(([id]) => id)))
    setBusy(false)
    if (refused.length === 0) toast.show({ kind: 'success', ...words })
    else {
      toast.show({
        kind: 'warning',
        title: t('accounting.review.notAll'),
        message: t('accounting.review.notAllText', { count: refused.length }),
      })
    }
  }

  async function complete() {
    if (isBusy || !editable || ticked.size === 0) return
    // What was typed there is not saved, and the review would end without it.
    const wrong = table.current?.querySelector<HTMLElement>('input[aria-invalid="true"]')
    if (wrong) return wrong.focus()
    setBusy(true)
    // A change that was refused is to be looked at first.
    if (!(await corrections.settle())) return setBusy(false)
    // Nobody ends the review of expenses that they have not seen: another page may hold some.
    const reports = chosen
      .filter(({ report }) => seen.isWhole(report))
      .map(({ report }) => ({ id: report.id, version: seen.versionOf(report) }))
    const unseen = chosen
      .filter(({ report }) => !seen.isWhole(report))
      .map(({ report }) => ({ id: report.id, code: NOT_ALL_SEEN }))
    const { data, error } =
      reports.length === 0 ? { data: { results: [] } } : await api.POST('/api/review/complete', { body: { reports } })
    if (data) {
      const words = { title: t('accounting.review.done'), message: t('accounting.review.doneText') }
      await finish([...data.results, ...unseen], words)
      return moveFocus()
    }
    // Some of it may have arrived all the same.
    await renew()
    setBusy(false)
    moveFocus()
    toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
  }

  /** Gives whether all of them went back. */
  async function sendBack(reason: string): Promise<boolean> {
    setBusy(true)
    await corrections.settle()
    const names = [...new Set(chosen.map(({ owner }) => owner))]
    const results: Result[] = []
    for (const { report } of chosen) {
      const { id } = report
      const version = seen.versionOf(report)
      const { error } = await api.POST('/api/review/{id}/return', {
        params: { path: { id } },
        body: { version, reason },
      })
      results.push({ id, code: error ? codeOf(error) : null })
    }
    await finish(results, {
      title: t('accounting.review.sentBack'),
      message: t('accounting.review.sentBackText', {
        count: names.length,
        names: new Intl.ListFormat(locale).format(names),
      }),
    })
    return results.every(({ code }) => code === null)
  }

  return {
    groups,
    chosen,
    saving: corrections.saving,
    ticked,
    refusals,
    isBusy,
    tick: (id: string, on: boolean) =>
      setTicked((now) => new Set(on ? [...now, id] : [...now].filter((each) => each !== id))),
    tickOnly: (ids: readonly string[]) => setTicked(new Set(ids)),
    correct: (expense: Expense, change: Change) => {
      corrections.correct(expense, change)
      // The reason that stands there may be about what is mended now.
      setRefusals((now) => new Map([...now].filter(([id]) => id !== expense.report.id)))
    },
    complete,
    sendBack,
    renew,
    /** For whoever closes a dialog after it: `onDone` is called once the page is drawn without it. */
    moveFocus,
    /** For another page: nothing of this one stays chosen. */
    forget: () => {
      setTicked(new Set())
      setRefusals(new Map())
    },
  }
}
