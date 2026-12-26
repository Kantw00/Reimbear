import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'

/** Lists, numbers of people and days, as a sentence in the language of the interface holds them. */
export function useWords() {
  const { t } = useTranslation()
  const locale = useLocale()
  const joined = (words: readonly string[]) =>
    new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(words)
  const countPeople = (count: number) => t('notices.people.count', { count })
  return {
    joined,
    countPeople,
    /** The names, or the number of people when there are many. */
    listed: (people: readonly { name: string }[]) =>
      people.length > 3 ? countPeople(people.length) : joined(people.map(({ name }) => name)),
    /** A day written YYYY-MM-DD, without its year when it is this one. */
    day: (day: string) => writeDay(day, locale, { year: 'unless-this-one' }),
  }
}
