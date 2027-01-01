import { writeAbout } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { Level, Trip } from './policyRoutes.ts'
import styles from './Till.module.css'
import { useWords } from './useWords.ts'

/** What happens above the amounts of a slip, as the company chose it, and whom to ask where it is blocked. */
export function Above({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const words = useWords(trip)
  const { night, meals, flights, ask } = trip
  const ofNight = night?.amount == null ? null : night.level
  const ofMeals = meals && [meals.breakfast, meals.lunch, meals.dinner, meals.day].some(Boolean) ? meals.level : null
  const say = (what: 'both' | 'night' | 'meals', level: Level | null) =>
    level && [t(`policy.page.above.${what}.${level}`), level === 'block' && words.ask(ask)].filter(Boolean).join(' ')
  const sentences =
    ofNight === ofMeals ? [say('both', ofNight)] : [say('night', ofNight), say('meals', ofMeals)].filter(Boolean)
  return (
    <>
      {sentences.map(
        (sentence) =>
          sentence && (
            <p key={sentence} className={styles.above}>
              {sentence}
            </p>
          ),
      )}
      {ofNight === 'warn' && <p>{t('policy.page.above.noRoom')}</p>}
      {flights.some(({ level, days }) => level === 'warn' && days !== null) && <p>{t('policy.page.above.flight')}</p>}
    </>
  )
}

/** Where the "about" of a slip comes from. Small, and last: what counts is the amount in the money of the company. */
export function Rate({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const words = useWords(trip)
  const about = trip.night?.about
  if (!about) return null
  const amount = writeAbout(about.amount, about.currency, locale)
  return (
    <p className={styles.rate}>{t(`policy.page.slip.rate.${about.source}`, { amount, day: words.day(about.day) })}</p>
  )
}
