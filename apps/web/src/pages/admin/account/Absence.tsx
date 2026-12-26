import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { isOpenTo } from '../../../app/Allowed.tsx'
import { Alert, Button, Card, Select, Skeleton, useToast } from '../../../components/index.ts'
import { DateField } from '../../../expenses/index.ts'
import { dateLocale } from '../../../i18n/dates.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Absence.module.css'

type Substitute = { userId: string; from: string; until: string }
type Named = { userId: string; name: string }

/** Who approves for the person while they are away, for someone who approves. */
export function Absence() {
  const { current } = useCompany()
  return isOpenTo(current?.roles ?? [], ['report.approve']) ? <OwnAbsence key={current?.id} /> : null
}

function OwnAbsence() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const title = useId()
  const { user } = useSession()
  const { data, code, loading, reload } = useApi(async () => {
    const [own, approvers] = await Promise.all([api.GET('/api/people/me'), api.GET('/api/people/approvers')])
    if (!own.data) return { error: own.error }
    if (!approvers.data) return { error: approvers.error }
    return { data: { substitute: own.data.substitute, approvers: approvers.data.people } }
  }, [])
  const others = data?.approvers.filter(({ userId }) => userId !== user?.id) ?? []

  return (
    <section className={styles.section} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>{t('notices.absence.title')}</h2>
        <p>{t('notices.absence.text')}</p>
      </div>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('notices.retry')}
          </Button>
        </Alert>
      )}
      {!data && code === null && <Skeleton lines={3} />}
      {data && others.length === 0 && !data.substitute && <p>{t('notices.absence.nobody')}</p>}
      {data && (others.length > 0 || data.substitute) && (
        <Plan
          // What was saved takes the place of what was typed.
          key={JSON.stringify(data.substitute)}
          saved={data.substitute}
          others={others}
          onSaved={reload}
        />
      )}
    </section>
  )
}

type PlanProps = { saved: Substitute | null; others: Named[]; onSaved: () => Promise<void> }

function Plan({ saved, others, onSaved }: PlanProps) {
  const { t, i18n } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [userId, setUserId] = useState(saved?.userId ?? '')
  const [from, setFrom] = useState(saved?.from ?? null)
  const [until, setUntil] = useState(saved?.until ?? null)
  const [asked, setAsked] = useState(false)
  const [sending, setSending] = useState<'save' | 'remove' | null>(null)
  const [code, setCode] = useState<string | null>(null)

  const substitute = others.find((one) => one.userId === userId)
  const wrong = {
    substitute: substitute ? undefined : t('notices.absence.missing.substitute'),
    from: from === null ? t('notices.absence.missing.from') : undefined,
    until:
      until === null
        ? t('notices.absence.missing.until')
        : // Days written YYYY-MM-DD sort as texts.
          from !== null && until < from
          ? t('notices.absence.missing.order')
          : undefined,
  }

  async function send(what: 'save' | 'remove', body: Substitute | null) {
    setSending(what)
    const { error } = await api.PUT('/api/people/me/substitute', { body })
    setSending(null)
    setCode(error ? codeOf(error) : null)
    if (error) return
    toast.show({ kind: 'success', message: t(body ? 'notices.absence.saved' : 'notices.absence.removed') })
    await onSaved()
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    if (Object.values(wrong).some((one) => one !== undefined) || !substitute || !from || !until) return
    void send('save', { userId: substitute.userId, from, until })
  }

  const day = (value: string | null) =>
    value === null
      ? '…'
      : new Intl.DateTimeFormat(dateLocale(i18n.language), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
          new Date(value),
        )

  return (
    <div className={styles.columns}>
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        <Select
          label={t('notices.absence.substitute')}
          hint={t('notices.absence.substituteHint')}
          value={substitute?.userId ?? ''}
          error={asked ? wrong.substitute : undefined}
          onChange={(event) => setUserId(event.target.value)}
        >
          <option value="">{t('notices.absence.choose')}</option>
          {others.map((one) => (
            <option key={one.userId} value={one.userId}>
              {one.name}
            </option>
          ))}
        </Select>
        <div className={styles.days}>
          <DateField
            label={t('notices.absence.from')}
            required
            value={from}
            error={asked ? wrong.from : undefined}
            onChange={setFrom}
          />
          <DateField
            label={t('notices.absence.until')}
            required
            value={until}
            error={asked ? wrong.until : undefined}
            onChange={setUntil}
          />
        </div>
        {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" loading={sending === 'save'}>
            {t('notices.absence.save')}
          </Button>
          {saved && (
            <Button variant="quiet" loading={sending === 'remove'} onClick={() => void send('remove', null)}>
              {t('notices.absence.remove')}
            </Button>
          )}
        </div>
      </form>
      {substitute && (
        <Card title={t('notices.absence.changes.title')} titleLevel={3}>
          <ul className={styles.changes}>
            <li>{t('notices.absence.changes.dates', { from: day(from), until: day(until), name: substitute.name })}</li>
            <li>{t('notices.absence.changes.still')}</li>
            <li>{t('notices.absence.changes.own', { name: substitute.name })}</li>
            <li>{t('notices.absence.changes.after')}</li>
          </ul>
        </Card>
      )}
    </div>
  )
}
