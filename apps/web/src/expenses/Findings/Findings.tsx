import type { Level } from '@reimbear/core'
import { classNames } from '../../components/classNames.ts'
import { Badge } from '../../components/index.ts'
import { writeRateDay } from '../../i18n/days.ts'
import { useDistanceUnit, useLocale, useTranslation } from '../../i18n/index.ts'
import expenses from '../../i18n/locales/en/expenses.json' with { type: 'json' }
import refusals from '../../i18n/locales/en/refusals.json' with { type: 'json' }
import { writePercent } from '../../i18n/percent.ts'
import { RefuseIcon, WarningIcon } from '../../icons/index.ts'
import { type FoundByPolicy, useFoundByPolicy } from '../policy/useFound.ts'
import styles from './Findings.module.css'

type Kind = keyof typeof refusals.findings
/** What says something else where the company counts in miles. */
type KindInMiles = keyof typeof expenses.parts.findings.inMiles

type Finding = {
  /** A rule of the company, or something that the server noticed. */
  kind: string
  level: Level
  /** What the owner of the expense wrote about it. */
  explanation?: string | null
  /** The rule as it was, where the page knows it. */
  rule?: FoundByPolicy['rule']
  /** The official rate that an amount is far from, and who published it. Or what the policy compared. */
  detail?: { official?: { source: 'ecb' | 'ec-monthly'; day: string } } & NonNullable<FoundByPolicy['detail']>
}

type FindingsProps = { findings: readonly Finding[]; className?: string | undefined }

/** How far from the official rate an amount is worth a look, in hundredths of a percent. */
export const FAR_FROM_RATE = 500

/** The server can be newer than the page that is open. */
const isKnown = (kind: string): kind is Kind => Object.hasOwn(refusals.findings, kind)
const isInMiles = (kind: string): kind is KindInMiles => Object.hasOwn(expenses.parts.findings.inMiles, kind)

const blocking = (findings: readonly Finding[]) => findings.filter(({ level }) => level === 'block')

/** What is odd about an expense, each with what to do. What keeps it from being sent comes first. */
export function Findings({ findings, className }: FindingsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const unit = useDistanceUnit()
  const foundByPolicy = useFoundByPolicy()
  if (findings.length === 0) return null
  const textOf = (finding: Finding) => {
    const { kind, detail } = finding
    const ofPolicy = foundByPolicy(finding)
    if (ofPolicy !== null) return ofPolicy
    if (unit === 'mile' && isInMiles(kind)) return t(`expenses.parts.findings.inMiles.${kind}`)
    if (!isKnown(kind)) return t('expenses.parts.findings.other')
    const most = writePercent(FAR_FROM_RATE, locale)
    const official = kind === 'charged-far-from-rate' ? detail?.official : undefined
    return official
      ? t(`expenses.parts.findings.farFrom.${official.source}`, { most, day: writeRateDay(official, locale) })
      : t(`refusals.findings.${kind}`, { most })
  }
  const sorted = [...blocking(findings), ...findings.filter(({ level }) => level === 'warn')]
  return (
    <ul className={classNames(styles.findings, className)} aria-label={t('expenses.parts.findings.label')}>
      {sorted.map((finding, index) => (
        // The same rule can speak twice, of two other expenses, and nothing here has a state of its own.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <li key={index} className={styles[finding.level]}>
          {finding.level === 'block' ? <RefuseIcon size={18} /> : <WarningIcon size={18} />}
          <div>
            <p>
              <strong>{t(`expenses.parts.findings.${finding.level}`)}</strong> {textOf(finding)}
            </p>
            {finding.explanation && (
              <p className={styles.explanation}>
                {t('expenses.parts.findings.explanation')}: <q>{finding.explanation}</q>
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
