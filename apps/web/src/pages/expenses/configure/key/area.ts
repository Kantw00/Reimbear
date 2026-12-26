import type { KeyState } from '../../../../expenses/reading/readingRoutes.ts'

/** What a company has a key for. The words of each are under its name in the texts of the settings. */
export type KeyArea = 'reading' | 'maps'

type Answer = Promise<{ error?: unknown }>

/** The requests about a key. The server tests a key that is saved, and keeps one that it could not test. */
export type KeyRequests = {
  save: (key: string) => Answer
  test: () => Answer
  /** The code of a key that is kept, and could not be tested. */
  untested: string
}

export type { KeyState }
