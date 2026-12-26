import { useState } from 'react'
import { codeOf } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'

type Page = { next: string | null }
type Ask<Answer> = (before?: string) => Promise<{ data?: Answer | undefined; error?: unknown }>

/** A list that the server gives in pages, from the latest. Asked again, it starts from the first page. */
export function usePages<Answer extends Page>(ask: Ask<Answer>) {
  const first = useApi(() => ask(), [])
  const [older, setOlder] = useState<{ first: Answer | null; pages: Answer[] }>({ first: null, pages: [] })
  // What followed an earlier first page does not have to follow the one of now.
  const following = older.first === first.data ? older.pages : []
  const pages = first.data === null ? [] : [first.data, ...following]
  const next = pages.at(-1)?.next ?? null

  /** Asks for the next page. Returns the code of a refusal, or null. */
  async function askOlder(): Promise<string | null> {
    if (next === null) return null
    const { data, error } = await ask(next)
    if (data === undefined) return codeOf(error)
    setOlder({ first: first.data, pages: [...following, data] })
    return null
  }
  return { ...first, pages, hasOlder: next !== null, askOlder }
}
