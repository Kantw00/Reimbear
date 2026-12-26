import { useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { isOpenTo } from '../../../app/Allowed.tsx'
import { useAddressed } from '../../../app/useAddressed.ts'
import { Alert, Button, Skeleton, Switch } from '../../../components/index.ts'
import { budgetShares } from '../../../expenses/reading/budgetShares.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Icon } from '../../../icons/Icon.tsx'
import styles from './NoticePreferences.module.css'
import { ALWAYS, groupsFor, type NoticeEmail, type NoticePreference } from './notice-emails.ts'

type Kind = NoticePreference['kind']

/** Which notices also come by email. What a person can choose follows from what they do in the company. */
export function NoticePreferences() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const title = useId()
  const { user } = useSession()
  const { current } = useCompany()
  const { data, code, loading, reload } = useApi(() => api.GET('/api/notice-preferences'), [current?.id])
  const part = useAddressed<HTMLElement>('notices', data !== null)
  if (!user || !current) return null

  return (
    <section ref={part} id="notices" tabIndex={-1} className={styles.emails} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>{t('notices.emails.title')}</h2>
        <p>{t('notices.emails.intro', { email: user.email })}</p>
      </div>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('notices.retry')}
          </Button>
        </Alert>
      )}
      {!data && code === null && <Skeleton lines={6} />}
      {data && (
        <Choices
          key={current.id}
          preferences={data.preferences}
          isMine={({ needs }) => isOpenTo(current.roles, needs)}
        />
      )}
    </section>
  )
}

type ChoicesProps = { preferences: NoticePreference[]; isMine: (email: NoticeEmail) => boolean }

function Choices({ preferences, isMine }: ChoicesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  /** What the server answered to each change. */
  const [saved, setSaved] = useState<Partial<Record<Kind, boolean>>>({})
  const [saving, setSaving] = useState<Kind | null>(null)
  const [failed, setFailed] = useState<{ email: NoticeEmail; code: string } | null>(null)
  const isOn = (kind: Kind) => saved[kind] ?? preferences.some((one) => one.kind === kind && one.email)
  const isLocked = (kind: Kind) => preferences.some((one) => one.kind === kind && one.always)

  async function change(email: NoticeEmail, wanted: boolean) {
    const { kind } = email
    if (saving !== null) return
    setSaving(kind)
    const { data, error } = await api.PATCH('/api/notice-preferences', { body: { kind, email: wanted } })
    setSaving(null)
    setFailed(error ? { email, code: codeOf(error) } : null)
    if (data) setSaved((now) => ({ ...now, [kind]: data.email }))
  }

  const always = ALWAYS.filter((email) => isLocked(email.kind) && isMine(email))
  return (
    <>
      {failed && (
        <Alert
          kind="danger"
          title={t(isOn(failed.email.kind) ? 'notices.emails.failedOn' : 'notices.emails.failedOff', {
            label: t(`notices.emails.kinds.${failed.email.label}`),
          })}
        >
          {errorText(failed.code)}
        </Alert>
      )}
      {groupsFor(isMine).map((group) => (
        <Group key={group.title} title={t(`notices.emails.${group.title}`)}>
          {group.emails.map((email) => (
            <li key={email.kind}>
              <Switch
                label={t(`notices.emails.kinds.${email.label}`)}
                hint={email.detail && t(`notices.emails.kinds.${email.detail}`, budgetShares(locale))}
                // It moves once the server has said so.
                checked={isOn(email.kind)}
                aria-busy={saving === email.kind || undefined}
                onChange={(event) => void change(email, event.target.checked)}
              />
            </li>
          ))}
        </Group>
      ))}
      <Group title={t('notices.emails.always')}>
        {always.map(({ label, detail }) => (
          <li key={label} className={styles.locked}>
            <span>
              <strong>{t(`notices.emails.kinds.${label}`)}</strong>{' '}
              {detail && (
                <span className={styles.quiet}>{t(`notices.emails.kinds.${detail}`, budgetShares(locale))}</span>
              )}
            </span>
            <Icon>
              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
            </Icon>
          </li>
        ))}
      </Group>
    </>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <ul className={styles.preferences}>{children}</ul>
    </section>
  )
}
