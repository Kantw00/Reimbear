import { useEffect, useState } from 'react'
import { useCompany } from '../../../api/company.tsx'
import { codeOf } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { readTab, writeTab } from '../../../api/tab-storage.ts'

/** A creation that was sent, with the id that stands for exactly this content. */
type Request<Content> = { id: string; content: Content }

function readRequest<Content>(key: string): Request<Content> | null {
  const stored = readTab(key)
  // Only this module writes it.
  return stored === null ? null : (JSON.parse(stored) as Request<Content>)
}

type Outcome = {
  /** What exists now, as the list of the server says. */
  id: string
  /** Whether it was there before the last request. */
  again: boolean
}

/**
 * Makes something once, however often the button is pressed. The id of a request is kept, across a reload too, until the
 * list of the server shows what it made: until then nobody knows whether an answer that was lost was a yes. The same
 * content is sent with the same id, and another content with another one.
 */
export function useCreation<Content>(name: string, listed: readonly { id: string }[]) {
  const { user } = useSession()
  const { current } = useCompany()
  const key = `reimbear.${name}.${current?.id}.${user?.id}`
  const [kept, setKept] = useState(() => readRequest<Content>(key))
  /** The id to look for in the list. It outlives the kept one when the server says that the id is taken. */
  const [sought, setSought] = useState<string | null>(kept?.id ?? null)
  const [code, setCode] = useState<string | null>(null)
  const [made, setMade] = useState<Outcome | null>(null)

  function keep(request: Request<Content> | null) {
    writeTab(key, request && JSON.stringify(request))
    setKept(request)
  }

  const isListed = sought !== null && listed.some(({ id }) => id === sought)
  // biome-ignore lint/correctness/useExhaustiveDependencies: finding it in the list is what ends the request
  useEffect(() => {
    if (sought === null || !isListed) return
    setMade({ id: sought, again: code === 'ID_ALREADY_USED' })
    setSought(null)
    setCode(null)
    keep(null)
  }, [isListed])

  /** Sends the content with its id. `post` returns the error of the answer, if any. */
  async function send(content: Content, post: (id: string) => Promise<{ error?: unknown }>): Promise<string | null> {
    const isSame = kept !== null && JSON.stringify(kept.content) === JSON.stringify(content)
    const request = isSame ? kept : { id: crypto.randomUUID(), content }
    keep(request)
    setSought(request.id)
    setMade(null)
    setCode(null)
    const { error } = await post(request.id)
    if (error === undefined) return null
    const refusal = codeOf(error)
    setCode(refusal)
    // It stands for something else: the next try needs another one.
    if (refusal === 'ID_ALREADY_USED') keep(null)
    return refusal
  }

  return {
    /** The content whose fate is not known yet. */
    kept: kept?.content ?? null,
    /** The refusal of the last request. */
    code,
    made,
    send,
  }
}
