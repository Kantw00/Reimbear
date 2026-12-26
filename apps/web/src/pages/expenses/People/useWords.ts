import { dateLocale } from '../../../i18n/dates.ts'
import { useTranslation } from '../../../i18n/index.ts'

/** Lists, numbers of people and days, as a sentence in the language of the interface holds them. */
export function useWords() {
  const { t, i18n } = useTranslation()
  const { language } = i18n
  const joined = (words: readonly string[]) =>
    new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(words)
  const countPeople = (count: number) => t('notices.people.count', { count })
  return {
    joined,
    countPeople,
    /** The names, or the number of people when there are many. */
    listed: (people: readonly { name: string }[]) =>
      people.length > 3 ? countPeople(people.length) : joined(people.map(({ name }) => name)),
    /** A day written YYYY-MM-DD, without its year. */
    day: (day: string) =>
      new Intl.DateTimeFormat(dateLocale(language), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
        new Date(day),
      ),
  }
}
