import type { KeyboardEvent } from 'react'

type ListKeys = {
  /** `next` is the line that the focus went to, or null when this one is the only one. */
  onApprove: (id: string, next: string | null) => void
  onRefuse: (id: string) => void
}

const openerOf = (line: Element | undefined) => line?.querySelector<HTMLElement>('[data-opener]') ?? null

/** Puts the focus on a line, and says whether the line is there. */
export function focusLine(id: string): boolean {
  const opener = openerOf(document.querySelector(`[data-line="${CSS.escape(id)}"]`) ?? undefined)
  opener?.focus()
  return opener !== null
}

/**
 * The keys of a list of lines, which count only while one of them has the focus: the arrows go from line to line, A
 * approves and R refuses. A key that is held down decides once: the next line would be decided before it was seen.
 */
export function listKeys({ onApprove, onRefuse }: ListKeys) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const line = (event.target as Element).closest('[data-line]')
    if (line === null) return
    const lines = [...event.currentTarget.querySelectorAll('[data-line]')].filter((one) => openerOf(one) !== null)
    const at = lines.indexOf(line)
    const id = line.getAttribute('data-line') ?? ''
    const key = event.key.toLowerCase()

    if (key === 'arrowdown') openerOf(lines[at + 1])?.focus()
    else if (key === 'arrowup') openerOf(lines[at - 1])?.focus()
    else if (key === 'a' && at !== -1) {
      const next = lines[at + 1] ?? lines[at - 1]
      if (!event.repeat) onApprove(id, next?.getAttribute('data-line') ?? null)
    } else if (key === 'r' && at !== -1) {
      if (!event.repeat) onRefuse(id)
    } else return
    event.preventDefault()
  }
}
