import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { countRead } from './news.ts'

type Which = { ids: string[] } | { all: true }

const listeners = new Set<(which: Which) => void>()

/** Calls the listener each time that notices were marked as read. Returns the function that stops it. */
export function onNoticesRead(listener: (which: Which) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Marks unread notices as read, some or all, and tells the bell and the page. Gives the code of a refusal, or null. */
export async function readNotices(which: Which): Promise<string | null> {
  const { error, response } = await api.POST('/api/notices/read', { body: which })
  if (!response.ok) return codeOf(error)
  countRead(which)
  for (const listener of listeners) listener(which)
  return null
}
