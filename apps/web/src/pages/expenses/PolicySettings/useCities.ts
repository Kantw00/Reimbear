import { useEffect, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { type Language, useTranslation } from '../../../i18n/index.ts'
import type { FoundCity } from './policyTypes.ts'

/** The server answers from a list of its own, so it is asked sooner than a service that counts each question. */
const PAUSE = 150

type Found = { cities: FoundCity[] | null; code: string | null }

/** The cities that a text can mean, asked at each pause in the typing. With null nothing is asked. */
export function useCities(text: string | null): Found {
  const { i18n } = useTranslation()
  const language = i18n.language as Language
  const [asked, setAsked] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), PAUSE)
    return () => clearTimeout(timer)
  }, [text])
  const { data, code, loading } = useApi<{ places: FoundCity[] }>(
    async () => (asked === null ? {} : api.GET('/api/places', { params: { query: { q: asked, language } } })),
    [asked, language],
  )
  const [last, setLast] = useState<{ answer: FoundCity[]; cities: FoundCity[] } | null>(null)
  const answer = data?.places ?? null
  // A whole country can come with the cities.
  if (answer !== null && answer !== last?.answer) {
    setLast({ answer, cities: answer.filter(({ city }) => city !== null) })
  }
  if (text === null) return { cities: null, code: null }
  const isAnswered = asked === text && !loading
  if (isAnswered && code !== null) return { cities: null, code }
  // Those of the text before stay until the next ones come. That there is none is only said of the text it is about.
  const cities = last?.cities ?? null
  return { cities: isAnswered || cities?.length ? cities : null, code: null }
}
