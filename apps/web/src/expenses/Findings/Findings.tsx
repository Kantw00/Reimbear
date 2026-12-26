import type { Level } from '@reimbear/core'
import { classNames } from '../../components/classNames.ts'
import { Badge } from '../../components/index.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import refusals from '../../i18n/locales/en/refusals.json' with { type: 'json' }
import { writePercent } from '../../i18n/percent.ts'
import { RefuseIcon, WarningIcon } from '../../icons/index.ts'
import styles from './Findings.module.css'

type Kind = keyof typeof refusals.findings

type Finding = {
  /** A rule of the company, or something that the server noticed. */
  kind: string
  level: Level
  /** What the owner of the expense wrote about it. */
  explanation?: string | null
}

type FindingsProps = { findings: readonly Finding[]; className?: string | undefined }

/** How far from the official rate an amount is worth a look, in hundredths of a percent. */
export const FAR_FROM_RATE = 500

/** The server can be newer than the page that is open. */
const isKnown = (kind: string): kind is Kind => Object.hasOwn(refusals.findings, kind)

const blocking = (findings: readonly Finding[]) => findings.filter(({ level }) => level === 'block')

/** What is odd about an expense, each with what to do. What keeps it from being sent comes first. */
export function Findings({ findings, className }: FindingsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  if (findings.length === 0) return null
  const sorted = [...blocking(findings), ...findings.filter(({ level }) => level === 'warn')]
  return (
    <ul className={classNames(styles.findings, className)} aria-label={t('expenses.parts.findings.label')}>
      {sorted.map(({ kind, level, explanation }, index) => (
        // The same rule can speak twice, of two other expenses, and nothing here has a state of its own.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <li key={index} className={styles[level]}>
          {level === 'block' ? <RefuseIcon size={18} /> : <WarningIcon size={18} />}
          <div>
            <p>
              <strong>{t(`expenses.parts.findings.${level}`)}</strong>{' '}
              {isKnown(kind)
                ? t(`refusals.findings.${kind}`, { most: writePercent(FAR_FROM_RATE, locale) })
                : t('expenses.parts.findings.other')}
            </p>
            {explanation && (
              <p className={styles.explanation}>
                {t('expenses.parts.findings.explanation')}: <q>{explanation}</q>
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** The same on the line of a list, where there is room for a word: how much there is to look at. */
export function FindingsMark({ findings, className }: FindingsProps) {
  const { t } = useTranslation()
  const stops = blocking(findings).length
  if (findings.length === 0) return null
  return stops > 0 ? (
    <Badge tone="danger" className={className}>
      {t('expenses.parts.findings.blockCount', { count: stops })}
    </Badge>
  ) : (
    <Badge tone="warning" className={className}>
      {t('expenses.parts.findings.warnCount', { count: findings.length })}
    </Badge>
  )
}
