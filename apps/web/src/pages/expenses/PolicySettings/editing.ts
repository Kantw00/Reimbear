import { createContext, useContext } from 'react'
import type { Context, Draft, Wrong } from './draft.ts'

type Editing = {
  draft: Draft
  saved: Draft
  /** A policy that was never saved has nothing to be compared with. */
  isNew: boolean
  /** Whoever only reads the sheet finds words where others find gaps. */
  isReadOnly: boolean
  context: Context
  /** The city of the company that is saved, by its name in the language of the page. */
  homeName: string | null
  /** The gaps that could not be saved as they are. */
  wrong: Readonly<Record<string, Wrong>>
  /** Where the page says what is wrong with a gap. */
  errorId: (gap: string) => string
  /** The field of a gap, which the focus goes back to. */
  fieldId: (gap: string) => string
  change: (part: Partial<Draft>) => void
  /** The one rule whose levels are open. */
  opened: string | null
  open: (rule: string | null) => void
}

export const EditingContext = createContext<Editing | null>(null)

export function useEditing(): Editing {
  const editing = useContext(EditingContext)
  if (editing === null) throw new Error('A rule stands on the sheet of the policy')
  return editing
}
