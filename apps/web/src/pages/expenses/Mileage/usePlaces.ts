import { useEffect, useState } from 'react'
import { useApi } from '../../../api/useApi.ts'
import { type FoundPlace, findPlaces } from '../../../expenses/maps/mapsRoutes.ts'
import { type Language, useTranslation } from '../../../i18n/index.ts'

/** Long enough for a word to be typed, too short to be a wait. Each question counts against the limit of the day. */
const PAUSE = 300

type Found = { places: FoundPlace[] | null; code: string | null }
const NOTHING: Found = { places: null, code: null }

/**
 * What the server proposes for a text, asked at each pause in the typing. For an empty text these are the places of the
 * last trips, and with null nothing is asked. While a longer or shorter text waits for its answer, the addresses of the
 * one before stay, and that nothing was found is only ever said of the text that it is about.
 */
export function usePlaces(text: string | null): Found {
  const { i18n } = useTranslation()
  const language = i18n.language as Language
  const [asked, setAsked] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), text ? PAUSE : 0)
    return () => clearTimeout(timer)
  }, [text])

  const { data, code, loading } = useApi<{ places: FoundPlace[] }>(
    async () => (asked === null ? {} : findPlaces(asked, language)),
    [asked, language],
  )
  const [last, setLast] = useState<(Found & { text: string }) | null>(null)
  const places = data?.places ?? null
  const isAnswered = asked !== null && asked === text && !loading
  if (isAnswered && (last?.text !== asked || last.places !== places || last.code !== code)) {
    setLast({ text: asked, places, code })
  }
  if (text === null && last !== null) setLast(null)
  if (text === null || last === null) return NOTHING
  if (last.text === text) return last
  return text !== '' && last.text !== '' && last.places?.length ? { places: last.places, code: null } : NOTHING
}
