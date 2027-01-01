import { useEffect, useLayoutEffect, useState } from 'react'
import { inCompany } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { blankForm, contentOf, type Dropped, type Expense, type Form, type FormContext, formOf } from './form.ts'
import { heldOf } from './held.ts'
import { createSaver, type News } from './saver.ts'

export type Change = (patch: (now: Form) => Partial<Form>) => void

type Shown = {
  form: Form
  /** The expense as the server gave it last, or null while it has none. */
  expense: Expense | null
  /** How far what is typed and what the server has are apart. */
  state: News['state']
  /** Why the last request failed. */
  code: string | null
  /** What the last change of country, of currency or of amount took away, in the currency that it was in. */
  dropped: (Dropped & { currency: string; isElsewhere: boolean }) | null
}

type Headers = Record<string, string>

/**
 * An expense in the hands of its owner, outside React: several fields can change at once without one undoing the other.
 * It belongs to the company in which it was begun, whose `headers` go with each request.
 */
function createDraft(id: string, stored: Expense | null, context: FormContext, headers: Headers) {
  let uses = context
  let shown: Shown = {
    form: stored ? formOf(stored, context) : blankForm(context.home, context.companyCurrency),
    expense: stored,
    state: stored ? 'saved' : 'untouched',
    code: null,
    dropped: null,
  }
  const listeners = new Set<() => void>()
  const show = (next: Partial<Shown>) => {
    shown = { ...shown, ...next }
    for (const listener of listeners) listener()
  }

  const saver = createSaver({
    id,
    headers,
    stored,
    saved: stored ? heldOf(stored, context) : contentOf(shown.form, context),
    current: (held) => contentOf(shown.form, uses, held),
    context: () => uses,
    tell: (news) => {
      if (news.state === 'failed') show({ state: news.state, code: news.code })
      else if (news.state !== 'saved') show({ state: news.state })
      else {
        const { expense, dropped } = news
        const { form } = shown
        const currency = shown.expense?.currency ?? context.companyCurrency
        // Without another country, it is the company that changed how it writes down taxes.
        const isElsewhere = shown.expense === null || shown.expense.country !== expense.country
        // Unless the person has already typed what the card was charged for the new amount.
        const isGone = dropped !== null && dropped.chargedAmount !== null && form.charged === dropped.chargedAmount
        show({
          state: news.state,
          code: null,
          expense,
          dropped: dropped ? { ...dropped, currency, isElsewhere } : shown.dropped,
          form: isGone ? { ...form, charged: null } : form,
        })
      }
    },
  })

  const change: Change = (patch) => {
    const { form, dropped } = shown
    const next = { ...form, ...patch(form) }
    const isElsewhere = next.country !== form.country || next.currency !== form.currency
    show({ form: next, dropped: isElsewhere ? null : dropped })
    saver.touch()
  }

  return {
    headers,
    change,
    save: saver.save,
    open: saver.open,
    close: saver.close,
    isDirty: saver.isDirty,
    /**
     * The rates of another day, for example, can change what is to be saved. That alone changes nothing on the server
     * while the person has not touched the expense: it may be open in another tab.
     */
    use: (context: FormContext) => {
      uses = context
      saver.schedule()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => shown,
  }
}

export type Draft = Shown & Pick<ReturnType<typeof createDraft>, 'headers' | 'change' | 'save' | 'close' | 'isDirty'>

export function useDraft(id: string, stored: Expense | null, context: FormContext): Draft {
  const company = useCompany().current?.id
  const [draft] = useState(() => createDraft(id, stored, context, company === undefined ? {} : inCompany(company)))
  const [shown, setShown] = useState(draft.snapshot)
  // With the first drawing and not a moment after it, as `useSyncExternalStore` would: a letter typed in between would
  // be taken back.
  useLayoutEffect(() => {
    const show = () => setShown(draft.snapshot())
    show()
    return draft.subscribe(show)
  }, [draft])

  useEffect(() => draft.use(context), [draft, context])

  // Whoever leaves the page has been asked. When the company or the person changed instead, what is typed is not theirs.
  useEffect(() => {
    draft.open()
    return draft.close
  }, [draft])

  const { headers, change, save, close, isDirty } = draft
  return { ...shown, headers, change, save, close, isDirty }
}
