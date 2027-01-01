import { MEALS } from '@reimbear/core'
import { useMemo } from 'react'
import { writeDay } from '../../i18n/days.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'

/** How a page calls each fact that an expense says for the policy. */
export const FACT_NAMES = {
  meal: 'policy.form.meal',
  city: 'policy.form.city',
  nights: 'policy.form.nights',
  travelsBy: 'policy.form.by.legend',
  fromCity: 'policy.form.from',
  toCity: 'policy.form.to',
  bookedOn: 'policy.form.booked',
  departsOn: 'policy.form.departure',
} as const
type Fact = keyof typeof FACT_NAMES

const isFact = (field: string): field is Fact => Object.hasOwn(FACT_NAMES, field)

/** The facts for the policy in words, as the server and a reading write them: `dinner`, `flight`, `2027-02-15`. */
export function useFactWords() {
  const { t } = useTranslation()
  const locale = useLocale()
  return useMemo(() => {
    const write = (field: Fact, text: string): string => {
      const meal = field === 'meal' && MEALS.find((one) => one === text)
      if (meal) return t(`policy.sum.parts.${meal}`)
      if (field === 'travelsBy' && (text === 'flight' || text === 'train')) return t(`policy.form.by.${text}`)
      const isDay = (field === 'bookedOn' || field === 'departsOn') && /^\d{4}-\d{2}-\d{2}$/.test(text)
      return isDay ? writeDay(text, locale, { year: 'unless-this-one' }) : text
    }
    return {
      /** The name of a fact, or null for any other field of an expense. */
      nameOf: (field: string) => (isFact(field) ? t(FACT_NAMES[field]) : null),
      /** What one says, or null for any other field. One that the person emptied says so. */
      write: (field: string, text: string) =>
        !isFact(field) ? null : text === '' ? t('policy.approval.emptied') : write(field, text),
    }
  }, [t, locale])
}
