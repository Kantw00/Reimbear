import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { missingIn } from '../../../expenses/policy/answer.ts'
import type { SentExpense, WholeReport } from './reports.ts'

/** Whether a limit could not be checked. That is no finding, and it has to be seen all the same. */
export const isUnchecked = ({ findings, policy }: SentExpense) => findings.length === 0 && missingIn(policy).length > 0

type Looking = {
  /** The expense that is open: the chosen one, else the first in which something was found or not checked. */
  expense: SentExpense | undefined
  /** Those in which something was found or not checked and that were not on the screen yet, what was found first. */
  left: readonly SentExpense[]
  open: (id: string) => void
  /** Goes on the part of the page that says what was sent and what was found. */
  found: RefObject<HTMLDivElement | null>
}

/** How much of the screen the banner covers at the top, and the bar of the decision at the bottom (useCoveredEdge). */
const coveredAt = (edge: 'top' | 'bar') =>
  Number.parseFloat(document.documentElement.style.getPropertyValue(`--rb-covered-${edge}`)) || 0

/** Whether a height of the window is where the person can see it. A part of a pixel hides nothing. */
const isInSight = (y: number) => y >= coveredAt('top') - 1 && y <= window.innerHeight - coveredAt('bar') + 1

/**
 * Which expense of a report is open, and which of the flagged ones the person has had before their eyes. One that is
 * open counts once what was found in it was on the screen from its first line to its last: on a phone it can stand far
 * below the list, or be passed on the way to the end of the page. A new version of the report has to be looked at
 * again.
 */
export function useLooking(report: WholeReport | null): Looking {
  // An object, so that a second press on the same line brings its expense back on the screen.
  const [chosen, setChosen] = useState<{ id: string } | null>(null)
  const [looked, setLooked] = useState<readonly string[]>([])
  const found = useRef<HTMLDivElement>(null)

  const expenses = report?.expenses ?? []
  const flagged = [...expenses.filter(({ findings }) => findings.length > 0), ...expenses.filter(isUnchecked)]
  const expense = expenses.find(({ id }) => id === chosen?.id) ?? flagged[0] ?? expenses[0]
  const keyOf = (id: string) => `${id} ${report?.version}`
  const shown = expense === undefined ? null : keyOf(expense.id)
  const look = (key: string) => setLooked((now) => (now.includes(key) ? now : [...now, key]))

  useLayoutEffect(() => {
    if (chosen !== null) found.current?.scrollIntoView?.({ block: 'nearest' })
  }, [chosen])

  /** Which ends of the open one were on the screen: it can be higher than the window. */
  const ends = useRef({ of: shown, top: false, bottom: false })
  const measure = useEffectEvent(() => {
    if (shown === null || found.current === null) return
    if (ends.current.of !== shown) ends.current = { of: shown, top: false, bottom: false }
    const { top, bottom } = found.current.getBoundingClientRect()
    ends.current.top ||= isInSight(top)
    ends.current.bottom ||= isInSight(bottom)
    if (ends.current.top && ends.current.bottom) look(shown)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: another expense or another version is measured anew
  useLayoutEffect(() => {
    measure()
    const onMove = () => measure()
    window.addEventListener('scroll', onMove, { passive: true })
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove)
      window.removeEventListener('resize', onMove)
    }
  }, [shown])

  return {
    expense,
    left: flagged.filter(({ id }) => !looked.includes(keyOf(id))),
    open: (id) => {
      setChosen({ id })
      look(keyOf(id))
    },
    found,
  }
}
