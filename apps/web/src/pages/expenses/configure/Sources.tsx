import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'
import type { RuleSource } from './types.ts'

const TOPICS = ['vat', 'mileage', 'retention'] as const
type Topic = (typeof TOPICS)[number]

type SourcesProps = {
  sources: readonly RuleSource[]
  /** Only what was read about this. */
  topic?: Topic
}

/** The documents that the rules of a country were read in, each with its day. They open beside the app. */
export function Sources({ sources, topic }: SourcesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const shown = TOPICS.filter((one) => topic === undefined || one === topic)
  return (
    <ul className={styles.sources}>
      {shown.flatMap((one) =>
        sources
          .filter((source) => source.topic === one)
          .map(({ url, readOn, confirmed }) => (
            <li key={`${one} ${url}`}>
              {topic === undefined && <strong>{t(`configure.parts.sources.topics.${one}`)}</strong>}{' '}
              <a href={url} target="_blank" rel="noreferrer">
                {shortAddress(url)}
              </a>
              , {t('configure.parts.sources.readOn', { day: writeDay(readOn, locale) })}
              {!confirmed && `, ${t('configure.parts.sources.unconfirmed')}`}
            </li>
          )),
      )}
    </ul>
  )
}

/** The site, and the end of the path, which tells two documents of one site apart. */
function shortAddress(url: string): string {
  const { hostname, pathname } = new URL(url)
  const last = pathname.split('/').findLast((part) => part !== '') ?? ''
  const end = last.length > 40 ? `…${last.slice(-40)}` : last
  return end === '' ? hostname : `${hostname}, ${end}`
}
