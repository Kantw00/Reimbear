import { useEffect, useState } from 'react'
import { useApi } from '../../../api/useApi.ts'
import { type Language, useTranslation } from '../../../i18n/index.ts'
import { type FoundPlaces, findPlaces } from './policyRoutes.ts'

/** Long enough for a few letters to be typed, too short to be a wait. */
const PAUSE = 200

type Proposals = {
  /** The last answer, which can still be that of a shorter text. */
  found: FoundPlaces | null
  /** Why there is none. */
  code: string | null
  /** Whether it is the answer for the very text. Only then can it say that nothing was found, or which is the first. */
  isCurrent: boolean
}
const NOTHING: Proposals = { found: null, code: null, isCurrent: false }

/** The places that a text can mean, asked at each pause in the typing. With null, nothing is asked. */
export function useProposals(text: string | null): Proposals {
  const { i18n } = useTranslation()
  const language = i18n.language as Language
  const [asked, setAsked] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), text === null ? 0 : PAUSE)
    return () => clearTimeout(timer)
  }, [text])

  const { data, code, loading } = useApi<FoundPlaces>(
    async () => (asked === null ? {} : findPlaces(asked, language)),
    [asked, language],
  )
  const [last, setLast] = useState<FoundPlaces | null>(null)
  if (data !== null && data !== last) setLast(data)
  if (text === null) {
    if (last !== null && asked === null) setLast(null)
    return NOTHING
  }
  const isCurrent = asked === text && !loading
  return { found: isCurrent ? data : last, code: isCurrent ? code : null, isCurrent: isCurrent && data !== null }
}
