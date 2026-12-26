import { useCallback } from 'react'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'

/** Why the server refused, as it says it. The words are chosen when they are shown, in the language of that moment. */
export type Refusal = {
  code: string
  /** Why a password is weak. Not every route says it. */
  reason?: string
  /** The seconds to wait after too many attempts. */
  retryAfter?: number
}

export function refusalOf(error: unknown): Refusal {
  const { reason, retryAfter } = error as { reason?: unknown; retryAfter?: unknown }
  return {
    code: codeOf(error),
    ...(typeof reason === 'string' && { reason }),
    ...(typeof retryAfter === 'number' && { retryAfter }),
  }
}

/** The number of characters that the server asks of a password. The fields say it before the person types. */
const PASSWORD_MIN_LENGTH = 12

/**
 * What the server would say of a password that is too short. Some routes do not give the reason, and each attempt counts
 * against a limit, so it is said without asking.
 */
export function refusalOfPassword(password: string): Refusal | null {
  const isShort = [...password.normalize('NFKC')].length < PASSWORD_MIN_LENGTH
  return isShort ? { code: 'WEAK_PASSWORD', reason: 'too-short' } : null
}

/** Gives the function that says a refusal in words. */
export function useRefusalText(): (refusal: Refusal) => string {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  return useCallback(
    ({ code, reason, retryAfter }) => {
      if (retryAfter === undefined) return errorText(reason ?? code)
      const inTime = new Intl.RelativeTimeFormat(locale)
      const when =
        retryAfter < 60 ? inTime.format(retryAfter, 'second') : inTime.format(Math.ceil(retryAfter / 60), 'minute')
      return t('auth.tryAgainIn', { when })
    },
    [t, locale, errorText],
  )
}
