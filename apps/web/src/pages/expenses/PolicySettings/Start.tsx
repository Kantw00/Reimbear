import type { PolicyLevel } from '@reimbear/core'
import { type Ref, useEffect, useEffectEvent, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { type Context, type Draft, draftOf, ELSEWHERE, withAmount } from './draft.ts'
import { PolicyPaper } from './PolicyPaper.tsx'
import type { Example, Rules } from './policyTypes.ts'
import { LevelLine } from './Rule.tsx'
import styles from './Start.module.css'
import type { Held } from './sheetStore.ts'

type StartProps = {
  rules: Rules
  context: Context
  titleRef: Ref<HTMLHeadingElement>
  onStart: (start: Pick<Held, 'draft' | 'example'>) => void
}

/** What stands here before a company has a policy: what it will look like, and two ways to begin. */
export function Start({ rules, context, titleRef, onStart }: StartProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const { data, code, reload } = useApi(() => api.GET('/api/policy/example'), [])
  const [isWanted, setWanted] = useState(false)
  const { currency } = context

  function startFrom(example: Example) {
    const { meals, nightsFrom, nights } = example
    const draft: Draft = draftOf(example.rules, context)
    onStart({
      example: { meals, nightsFrom },
      draft: {
        ...draft,
        ...withAmount(draft, ELSEWHERE, nights.elsewhere, context),
        neverPaid: draft.neverPaid || t('policySettings.example.never'),
      },
    })
  }
  const begin = useEffectEvent(startFrom)
  useEffect(() => {
    // Somebody was faster than the answer.
    if (isWanted && data !== null) begin(data)
  }, [isWanted, data])

  /** The rules that are in force without a policy. They stand on either sheet. */
  const inForce = [
    ...(rules.receipt.level === null ? [] : [t('configure.rules.receipt.name')]),
    ...(rules.delay.level === null ? [] : [t('configure.rules.late.name')]),
    ...(rules.duplicate.level === null ? [] : [t('configure.rules.duplicate.name')]),
    ...(rules.limits.length === 0 ? [] : [t('policySettings.start.limits', { count: rules.limits.length })]),
  ]

  return (
    <div className={styles.start}>
      <div className={styles.words}>
        <h2 ref={titleRef} tabIndex={-1}>
          {t('policySettings.start.title')}
        </h2>
        <p>{t('policySettings.start.text')}</p>
        <div className={styles.buttons}>
          <Button loading={isWanted} onClick={() => (data ? startFrom(data) : setWanted(true))}>
            {t('policySettings.start.example')}
          </Button>
          <Button variant="secondary" onClick={() => onStart({ draft: draftOf(rules, context), example: null })}>
            {t('policySettings.start.empty')}
          </Button>
        </div>
        <p className={styles.quiet}>{t('policySettings.start.private')}</p>
        {inForce.length > 0 && (
          <p className={styles.quiet}>
            {t('policySettings.start.inForce', {
              rules: new Intl.ListFormat(locale, { type: 'conjunction' }).format(inForce),
            })}
          </p>
        )}
        {code !== null && (
          <Alert kind="danger">
            <p>{errorText(code)}</p>
            <Button variant="secondary" onClick={() => void reload()}>
              {t('configure.parts.retry')}
            </Button>
          </Alert>
        )}
      </div>
      <PolicyPaper>
        <p className={styles.sampleTitle}>{t('policySettings.start.sample')}</p>
        {data ? <Sample example={data} currency={currency} /> : <Skeleton lines={4} height="3rem" />}
      </PolicyPaper>
    </div>
  )
}

function Sample({ example, currency }: { example: Example; currency: string }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { meals, hotels, longFlight, train } = example.rules
  const dinner = meals.amounts[0]?.dinner ?? null
  const { elsewhere } = example.nights
  const upTo = (amount: number) => t('policySettings.start.upTo', { amount: writeLimit(amount, currency, locale) })
  const line = (what: string, text: string, level: PolicyLevel | null) => ({
    ...{ what, text },
    level: level ?? ('off' as const),
  })
  const lines = [
    ...(dinner === null ? [] : [line(t('policySettings.subjects.dinner'), upTo(dinner), meals.level)]),
    ...(elsewhere === null ? [] : [line(t('policySettings.names.hotels'), upTo(elsewhere), hotels.level)]),
    line(
      t('policySettings.names.longFlight'),
      t('policySettings.start.book', { count: longFlight.days ?? 0 }),
      longFlight.level,
    ),
    line(
      t('policySettings.names.train'),
      t(`policySettings.trainClasses.${train.travelClass ?? 'second'}`),
      train.level,
    ),
  ]
  return (
    <ul className={styles.sample}>
      {lines.map(({ what, text, level }) => (
        <li key={what}>
          <strong>{what}</strong>
          <span>{text}</span>
          <span className={styles.level}>
            <LevelLine level={level} />
            {t(`configure.parts.levels.${level}`)}
          </span>
        </li>
      ))}
    </ul>
  )
}
