import { useEffect, useEffectEvent, useRef } from 'react'
import { useToast } from '../components/Toast/Toast.tsx'
import { applyLanguage, isLanguage, type Language, onLanguageChosen } from '../i18n/index.ts'
import { api } from './client.ts'
import { codeOf, useErrorText } from './errors.ts'
import { readTab, writeTab } from './tab-storage.ts'

/**
 * The language that the person chose and that their account does not have yet. The tab remembers it, because a sign-in
 * with an identity provider leaves the app and loads it again.
 */
const CHOICE = 'reimbear.language-choice'

/**
 * Keeps the language of the interface and the one of the account the same. The account decides when it is opened, unless
 * the person chose a language in this tab: that choice is saved to the account, now or once they are signed in.
 */
export function useAccountLanguage(
  account: { id: string; locale: Language } | null,
  onSaved: (language: Language) => void,
): void {
  const toast = useToast()
  const errorText = useErrorText()
  const saved = useRef<Language | null>(null)
  const owner = useRef<string | null>(null)
  const saving = useRef(Promise.resolve())
  const refused = useEffectEvent((code: string) => toast.show({ kind: 'danger', message: errorText(code) }))
  const done = useEffectEvent(onSaved)

  // One request at a time, so that the last choice is also the last one to arrive.
  const save = useEffectEvent(() => {
    saving.current = saving.current.then(async () => {
      const choice = readTab(CHOICE)
      const chooser = owner.current
      if (!isLanguage(choice) || saved.current === null) return
      if (choice !== saved.current) {
        const { error } = await api.PATCH('/api/account', { body: { locale: choice } })
        // Someone else has the session by now. The language of their account decides.
        if (owner.current !== chooser) return
        // The choice stays in this tab, and is tried again when the app is loaded again.
        if (error) return void refused(codeOf(error))
        saved.current = choice
        done(choice)
      }
      if (readTab(CHOICE) === choice) writeTab(CHOICE, null)
    })
  })

  useEffect(
    () =>
      onLanguageChosen((language) => {
        writeTab(CHOICE, language)
        save()
      }),
    [],
  )

  const id = account?.id ?? null
  const locale = account?.locale ?? null
  useEffect(() => {
    // Whoever signs in next in this tab did not make the choice of the person who left.
    if (owner.current !== null && owner.current !== id) writeTab(CHOICE, null)
    owner.current = id
    saved.current = locale
    if (locale === null) return
    if (readTab(CHOICE) === null) void applyLanguage(locale)
    else save()
  }, [id, locale])
}
