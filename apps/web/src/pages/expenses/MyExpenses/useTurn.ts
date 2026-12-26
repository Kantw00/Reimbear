import { useEffect, useRef, useState } from 'react'
import { ITEM } from '../../../expenses/lastList.ts'
import type { Expense, Home } from './load.ts'

type Finding = Pick<Expense['findings'][number], 'kind' | 'level' | 'explanation'>

/** What stayed where it was, and why. */
export type Held = { id: string; name: string; to: string; code: string; findings: readonly Finding[] }

/** The two lists whose lines leave when something is done with them, by the id of their heading. */
export type Place = 'waiting' | 'unsent'

/** Marks a message with what stayed. */
export const HELD = 'data-held'

type Landing = { place: Place; near: readonly string[]; into: string | undefined; from: Element | null }

/**
 * One thing is done with the items of the page at a time. What it leaves behind is kept with its reason, and the focus,
 * whose control may have left with its line, goes to what comes next.
 */
export function useTurn({ underWay }: Pick<Home, 'underWay'>) {
  const [isBusy, setBusy] = useState(false)
  const [held, setHeld] = useState<{ place: Place; items: readonly Held[] }>({ place: 'unsent', items: [] })
  const [landing, setLanding] = useState<Landing | null>(null)
  const isTaken = useRef(false)

  // Once the page shows what became of the items.
  useEffect(() => {
    if (landing !== null) land(landing)
  }, [landing])

  /**
   * To call before the lines of these items leave. It gives the function to call afterwards, with the item that they went
   * into, if any.
   */
  function leaveFrom(place: Place, ids: readonly string[]) {
    const from = document.activeElement
    const order = linesIn(place).map((line) => line.getAttribute(ITEM) ?? '')
    const at = order.findIndex((id) => ids.includes(id))
    // The first of them comes first: it may still be there.
    const near = [...order.slice(Math.max(at, 0)), ...order.slice(0, Math.max(at, 0)).reverse()]
    setHeld({ place, items: [] })
    return (into?: string) => setLanding({ place, near, into, from })
  }

  /** Does it unless something else is under way. What stays is told through `hold`, as soon as it is known. */
  async function take(
    place: Place,
    ids: readonly string[],
    action: (hold: (items: readonly Held[]) => void) => Promise<void>,
  ) {
    if (isTaken.current) return
    isTaken.current = true
    setBusy(true)
    const arrive = leaveFrom(place, ids)
    await action((items) => setHeld({ place, items }))
    isTaken.current = false
    setBusy(false)
    arrive()
  }

  /** A report that arrived without an answer does not stay, once the page shows it on its way. */
  const heldIn = (place: Place) =>
    held.place === place ? held.items.filter(({ id }) => !underWay.some((report) => report.id === id)) : []

  return { isBusy, heldIn, leaveFrom, take }
}

export type Turn = ReturnType<typeof useTurn>

const linesIn = (place: Place) => [...document.querySelectorAll<HTMLElement>(`[aria-labelledby="${place}"] [${ITEM}]`)]

/** The focus goes to what stayed, or else to the next line, or else to the title of the list that comes next. */
function land({ place, near, into, from }: Landing): void {
  const { activeElement: now, body } = document
  const stayed = document.querySelector<HTMLElement>(`[${HELD}]`)
  // Whoever went on to something else meanwhile is not called back.
  if (now !== null && now !== body && !(stayed && now === from)) return
  const left = linesIn(place)
  const lineOf = (id: string) => left.find((line) => line.getAttribute(ITEM) === id)
  const line =
    // It can be in the other list.
    (into !== undefined && document.querySelector(`[${ITEM}="${into}"]`)) ||
    near.map(lineOf).find((found) => found !== undefined) ||
    left[0]
  const target =
    stayed ?? line?.querySelector('a') ?? document.getElementById('unsent') ?? document.getElementById('sent')
  target?.focus()
}
