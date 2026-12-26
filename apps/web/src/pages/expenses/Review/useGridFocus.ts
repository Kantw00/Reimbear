import { type KeyboardEvent, type RefObject, useCallback, useLayoutEffect, useRef } from 'react'

const STOP = '[data-stop]'

/** The columns that can hold the focus, in the order of the page. */
const COLUMNS = [
  ...['select', 'date', 'text', 'finding', 'reverse'],
  ...['account', 'rate', 'vat', 'amount', 'receipt', 'comments'],
]

/** The stops of each row that has some, in the order of the page. */
function rowsOf(table: HTMLElement): HTMLElement[][] {
  return [...table.querySelectorAll('tr')]
    .map((row) => [...row.querySelectorAll<HTMLElement>(STOP)])
    .filter((stops) => stops.length > 0)
}

const columnOf = (stop: HTMLElement | undefined) => stop?.dataset.stop
const orderOf = (column: string | undefined) => (column === undefined ? -1 : COLUMNS.indexOf(column))

/** The stop of a row in a column or, where the row has none there, the nearest one before it. */
const stopIn = (row: HTMLElement[] | undefined, column: string | undefined) =>
  row?.findLast((stop) => orderOf(columnOf(stop)) <= orderOf(column)) ?? row?.[0]

const rowKeyOf = (stop: HTMLElement) => stop.closest('tr')?.dataset.row

type Place = { row: string | undefined; column: string | undefined; index: number }
const START: Place = { row: undefined, column: undefined, index: 0 }

/**
 * One stop of the Tab key for a whole table, and the arrows inside it: a roving focus. Each element that can hold it is
 * marked with `data-stop`, the name of its column, and starts with `tabIndex={-1}`; each row has a key in `data-row`.
 * Which one is the stop of the Tab key is kept on the page and not in React, so that an arrow draws nothing again.
 * `around` takes the focus when the whole table goes away with it.
 */
export function useGridFocus(table: RefObject<HTMLElement | null>, around: RefObject<HTMLElement | null>) {
  const place = useRef<Place>(START)
  /** The column that the arrows up and down keep to, also over a row that lacks it. */
  const wanted = useRef<string | undefined>(undefined)
  const isMoving = useRef(false)
  const isInside = useRef(false)

  /** The element at the place that had the focus last, or what took its place when that row is gone. */
  const find = useCallback((): HTMLElement | undefined => {
    if (table.current === null) return undefined
    const rows = rowsOf(table.current)
    const { row, column, index } = place.current
    const same = rows.find(([first]) => first !== undefined && rowKeyOf(first) === row && row !== undefined)
    return stopIn(same ?? rows[Math.min(index, rows.length - 1)], column)
  }, [table])

  const focus = useCallback(() => find()?.focus(), [find])

  /** For other lines than before: the focus goes to the first stop. */
  const start = useCallback(() => {
    place.current = START
    focus()
  }, [focus])

  // After every change of the page: rows come and go, and a cell that is edited has no stop for a while.
  useLayoutEffect(() => {
    if (table.current === null) {
      if (isInside.current && document.activeElement === document.body) around.current?.focus()
      isInside.current = false
      return
    }
    // A dialog that closes gives the focus back without a word to React.
    if (table.current.contains(document.activeElement)) isInside.current = true
    const stop = find()
    for (const other of table.current.querySelectorAll<HTMLElement>(STOP)) other.tabIndex = other === stop ? 0 : -1
    // What had the focus was taken away with its row.
    if (isInside.current && document.activeElement === document.body) stop?.focus()
  })

  function onFocus(target: EventTarget) {
    isInside.current = true
    const stop = target instanceof HTMLElement ? target.closest<HTMLElement>(STOP) : null
    if (stop === null || table.current === null) return
    const index = rowsOf(table.current).findIndex((stops) => stops.includes(stop))
    place.current = { row: rowKeyOf(stop), column: columnOf(stop), index }
    // The pointer and the Tab key choose a column as the arrows to the side do.
    if (!isMoving.current) wanted.current = columnOf(stop)
    for (const other of table.current.querySelectorAll<HTMLElement>(STOP)) other.tabIndex = other === stop ? 0 : -1
  }

  /** The focus went to something else, and not because its element was taken away. */
  function onBlur(next: EventTarget | null) {
    if (next instanceof Node && !table.current?.contains(next)) isInside.current = false
  }

  /** Moves the focus for a key that does so. Gives whether it was one. */
  function move(event: KeyboardEvent, stop: HTMLElement): boolean {
    if (table.current === null || event.metaKey || event.altKey) return false
    const rows = rowsOf(table.current)
    const index = rows.findIndex((stops) => stops.includes(stop))
    const row = rows[index] ?? []
    const at = row.indexOf(stop)
    const along = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: row.length - 1 }[event.key]
    if (along !== undefined) {
      const edge = event.key === 'Home' ? rows[0]?.[0] : rows.at(-1)?.at(-1)
      const next = event.ctrlKey && (event.key === 'Home' || event.key === 'End') ? edge : row[along]
      next?.focus()
      return true
    }
    const down = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (down === undefined) return false
    isMoving.current = true
    stopIn(rows[index + down], wanted.current)?.focus()
    isMoving.current = false
    return true
  }

  return { focus, start, move, onFocus, onBlur }
}
