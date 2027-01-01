import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ChevronDownIcon } from '../../../icons/index.ts'
import type { Category } from '../configure/types.ts'
import type { Context } from './draft.ts'
import styles from './History.module.css'
import type { Policy, SettingChange } from './policyTypes.ts'
import { useChangeWords } from './useChangeWords.ts'

const AT_ONCE = 20
/** A change of a whole list can have hundreds of lines. */
const MOST_LINES = 8

type HistoryProps = { policy: Policy; categories: readonly Category[]; context: Context; timeZone: string }

/** Who changed what of the policy, folded away under its title. It is asked for when somebody opens it. */
export function History(props: HistoryProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  return (
    <details className={styles.history} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <h2>{t('policySettings.history.title')}</h2>
        <ChevronDownIcon />
      </summary>
      {isOpen && <Changes {...props} />}
    </details>
  )
}

function Changes({ policy, categories, context, timeZone }: HistoryProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const wordsOf = useChangeWords({ policy, categories, context })
  const [older, setOlder] = useState<{ changes: SettingChange[]; next: string | null } | null>(null)
  const [isAsking, setAsking] = useState(false)
  // Another change of the policy is another history.
  const { data, code, reload } = useApi(() => changesBefore(null), [policy])
  const changes = [...(data?.changes ?? []), ...(older?.changes ?? [])]
  const next = older ? older.next : (data?.next ?? null)

  async function askForOlder() {
    setAsking(true)
    const answer = await changesBefore(next)
    setAsking(false)
    if (answer.data) setOlder({ changes: [...(older?.changes ?? []), ...answer.data.changes], next: answer.data.next })
  }

  if (code !== null) {
    return (
      <Alert kind="danger">
        <p>{errorText(code)}</p>
        <Button variant="secondary" onClick={() => void reload()}>
          {t('configure.parts.retry')}
        </Button>
      </Alert>
    )
  }
  if (data === null) return <Skeleton lines={4} />
  if (changes.length === 0) return <p>{t('policySettings.history.empty')}</p>
  return (
    <>
      <ol className={styles.changes}>
        {changes.map(({ id, actor, at, before, after }) => {
          const lines = wordsOf(before, after)
          return (
            <li key={id}>
              <p className={styles.who}>
                <strong>{actor.name}</strong> {writeDay(at, locale, { timeZone })}
              </p>
              <ul>
                {lines.slice(0, MOST_LINES).map((line) => (
                  <li key={line}>{line}</li>
                ))}
                {lines.length > MOST_LINES && (
                  <li>{t('policySettings.history.more', { count: lines.length - MOST_LINES })}</li>
                )}
              </ul>
            </li>
          )
        })}
      </ol>
      {next !== null && (
        <Button variant="secondary" loading={isAsking} onClick={() => void askForOlder()}>
          {t('policySettings.history.older')}
        </Button>
      )}
    </>
  )
}

const changesBefore = (before: string | null) =>
  api.GET('/api/setting-changes', {
    params: { query: { area: 'rule', limit: AT_ONCE, ...(before !== null && { before }) } },
  })
