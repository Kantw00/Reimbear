import { useEffect, useMemo, useState } from 'react'
import { currentUserId } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { readTab, writeTab } from '../../../api/tab-storage.ts'
import { type Context, countChanges, type Draft, draftOf, ELSEWHERE, rebased } from './draft.ts'
import type { Example, Policy, Rules } from './policyTypes.ts'
import { useAskBeforeClosing } from './useAskBeforeClosing.ts'

/** A sheet that somebody is writing, with the one that they began with. */
export type Held = {
  base: Rules
  version: number
  draft: Draft
  /** Where the amounts of the example come from, as long as they are not saved. */
  example: Pick<Example, 'meals' | 'nightsFrom'> | null
  /** The amount for everywhere else is that of the person, and stays when somebody else enters another one. */
  hasOwnNight?: boolean
}

/** As the tab keeps it: with whether anything would be lost, which the other pages of the policy cannot work out. */
type Kept = Held & { isUnsaved: boolean }

function read(name: string): Kept | null {
  const text = readTab(name)
  if (text === null) return null
  try {
    return JSON.parse(text) as Kept
  } catch {
    return null
  }
}

function useName(): string {
  const companyId = useCompany().current?.id ?? ''
  return `reimbear.policy.${companyId}.${currentUserId() ?? ''}`
}

const hasNight = ({ gaps }: Draft) => (gaps[ELSEWHERE] ?? '').trim() !== ''

/**
 * Lets the browser ask before the tab is closed on a page that the sheet leads to: what waits on the sheet is lost with
 * the tab, and so is what the page `holds` itself.
 */
export function useAskForSheet(holds = false): void {
  const name = useName()
  const isUnsaved = useMemo(() => read(name)?.isUnsaved === true, [name])
  useAskBeforeClosing(holds || isUnsaved)
}

/**
 * Keeps what is typed on the sheet in this tab, for one person in one company, so that the way to the hotels and back
 * loses nothing. When somebody else saved the policy meanwhile, what was typed is put on theirs, and `isOvertaken` says
 * so.
 */
export function useHeldSheet(policy: Policy, context: Context) {
  const name = useName()
  const [held, setHeld] = useState<Held | null>(() => read(name))
  const [isOvertaken, setOvertaken] = useState(false)
  const { isSet } = policy
  useEffect(() => {
    const isUnsaved = ({ draft, base, hasOwnNight }: Held): boolean =>
      !isSet || countChanges(draft, draftOf(base, context), context) > 0 || hasOwnNight === true || hasNight(draft)
    writeTab(name, held && JSON.stringify({ ...held, isUnsaved: isUnsaved(held) } satisfies Kept))
  }, [name, held, isSet, context])

  // An answer that is older than what this person saved is on its way out.
  const version = policy.version ?? 0
  if (held !== null && version > held.version) {
    const [before, now] = [draftOf(held.base, context), draftOf(policy.rules, context)]
    setHeld({ ...held, base: policy.rules, version, draft: rebased(held.draft, before, now, context) })
    setOvertaken(true)
  }

  function hold(next: Held | null) {
    setHeld(next)
    setOvertaken(false)
  }
  return { held, isOvertaken, change: setHeld, hold }
}
