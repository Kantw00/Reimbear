import { useEffect, useEffectEvent, useState } from 'react'
import type { Reading, ReadingFields } from '../../../expenses/reading/useReading.ts'
import { isBlank, isFactField } from './facts.ts'
import { fieldAt } from './fieldAt.ts'
import { asking, type Form, type FormContext, type Question, type ReadField } from './form.ts'
import { EVERY_FACT, factsAsked } from './policyUse.ts'
import {
  type Comparison,
  compare,
  type FillContext,
  type FormField,
  kindOf,
  proposalFor,
  proposalOf,
  READ_FIELDS,
} from './readingFields.ts'
import type { Draft } from './useDraft.ts'

/** What was read on the receipt, and what the person says of it. */
export type ReadFields = {
  read: ReadingFields | null
  /** How each field stands beside what was read, once something was. */
  compared: Comparison | null
  /**
   * What the reading was unsure of, and that the person has neither confirmed nor changed yet. A fact for the policy is
   * only asked about while the form says one that counts under its category, as on the server.
   */
  doubted: readonly ReadField[]
  isConfirmed: (name: ReadField) => boolean
  confirm: (name: ReadField) => void
  /** Changes the form where this field is. A change by hand settles a doubt, like a confirmation. */
  edit: (name: FormField, patch: (now: Form) => Partial<Form>) => void
  /** Says that an amount in the form begins to ask what it means, or no longer does. That settles no doubt. */
  ask: (part: Question['part'], field: string, isAsking: boolean) => void
  /**
   * To call as soon as something is typed at a place of the form, whether or not it can be read yet. Nothing is filled
   * in there any more. It settles no doubt, which only a value does.
   */
  hold: (place: EventTarget | null) => void
  /** Puts what was read in this field, or undefined where that does not fit. */
  use: (name: FormField) => (() => void) | undefined
  /** Fills in what is still empty, or null when nothing would change. */
  fill: (() => void) | null
  /** Fields were filled in on this page. */
  isFilled: boolean
}

const none: ReadonlySet<FormField> = new Set()

type Options = {
  draft: Pick<Draft, 'form' | 'expense' | 'change'>
  reading: Reading
  context: FormContext & FillContext
}

export function useReadFields({ draft, reading, context }: Options): ReadFields {
  const { form, expense, change } = draft
  const { fields: read, isInTime } = reading
  // The country and the currency of an expense in which something was entered before may have been chosen. That keeps
  // them as they are, and is no answer to a doubt: the page does not know who put them there.
  const [touched, setTouched] = useState<ReadonlySet<FormField>>(() =>
    expense && (expense.merchant !== null || expense.amount !== null || expense.spentOn !== null)
      ? new Set(['country', 'currency'])
      : none,
  )
  /** What was changed by hand on this page. Only that answers a doubt that comes after it. */
  const [edited, setEdited] = useState(none)
  const [filled, setFilled] = useState(none)
  /** The receipt whose reading has filled in what it could, or was left as an offer. */
  const [settledId, setSettledId] = useState<string | null>(null)
  const isSettled = settledId === form.receiptId

  const isDoubtful = (name: FormField): name is ReadField => {
    if (read === null || name === 'merchantLatin') return false
    if (isFactField(name)) return read.facts?.[name]?.certain === false
    return !read[name].certain && read[name].value !== null
  }
  const settling = (names: readonly FormField[], now: Form): Partial<Form> => {
    const confirmed = names.filter((name) => isDoubtful(name) && !now.confirmed.includes(name)) as ReadField[]
    return confirmed.length === 0 ? {} : { confirmed: [...now.confirmed, ...confirmed] }
  }

  const touch = (name: FormField) => setTouched((now) => (now.has(name) ? now : new Set([...now, name])))
  const edit: ReadFields['edit'] = (name, patch) => {
    touch(name)
    setEdited((now) => (now.has(name) ? now : new Set([...now, name])))
    change((now) => ({ ...patch(now), ...settling([name], now) }))
  }

  const compared = read && compare(read, form, context)
  const proposalWith = (busy: FormField | null) => read && proposalOf(read, form, { touched, filled, busy }, context)
  const fillWith = (busy: FormField | null) => {
    const proposal = proposalWith(busy)
    if (proposal === null || proposal.names.length === 0) return
    setFilled((now) => new Set([...now, ...proposal.names]))
    change(() => proposal.patch)
  }
  const isOffered = isSettled && (proposalWith(null)?.names.length ?? 0) > 0

  const arrive = useEffectEvent(() => {
    // Whoever typed something before the doubt was known has answered it.
    const typed = [...edited].filter((name) => compared !== null && compared[name] !== 'empty')
    const answered = settling(typed, form)
    if (answered.confirmed) change(() => answered)
    // The field in which the person is stays as it is. What was read is offered there.
    if (isInTime) fillWith(fieldAt(document.activeElement))
  })
  // What the policy asks for is filled in together with the rest, or it would be told as taken out.
  const isArrived = read !== null && !isSettled && context.facts !== null
  useEffect(() => {
    if (!isArrived) return
    arrive()
    setSettledId(form.receiptId)
  }, [isArrived, form.receiptId])

  const asked = factsAsked(context.facts ?? EVERY_FACT, {
    ...{ kind: kindOf(form.categoryId, context), travelsBy: form.travelsBy, read: read?.facts },
  })

  return {
    read,
    compared,
    doubted: [...READ_FIELDS, ...asked.filter((name) => !isBlank(form[name]))].filter(
      (name) => isDoubtful(name) && !form.confirmed.includes(name),
    ),
    isConfirmed: (name) => isDoubtful(name) && form.confirmed.includes(name),
    confirm: (name) => change((now) => settling([name], now)),
    edit,
    ask: (part, field, isAsking) => change(asking(part, field, isAsking)),
    hold: (place) => {
      // A list tells its choice in a second event, and drawing it again before that would undo the choice.
      const name = place instanceof HTMLInputElement ? fieldAt(place) : null
      if (name !== null) touch(name)
    },
    use: (name) => {
      const { patch, names } = read ? proposalFor(name, read, form, context) : { patch: {}, names: [] }
      if (!names.includes(name)) return undefined
      return () => {
        // The value is that of the receipt from here on, and no longer one that was typed.
        const without = (now: ReadonlySet<FormField>) => new Set([...now].filter((one) => !names.includes(one)))
        setTouched(without)
        setEdited(without)
        setFilled((now) => new Set([...now, ...names]))
        // Nothing said that a fact was hard to read while its field was empty, so that is asked now.
        const seen = names.filter((one) => !isFactField(one))
        change((now) => ({ ...patch, ...settling(seen, now) }))
      }
    },
    fill: isOffered ? () => fillWith(null) : null,
    isFilled: filled.size > 0,
  }
}
