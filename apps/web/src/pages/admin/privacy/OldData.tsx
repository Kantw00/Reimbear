import { useId, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Button, Table, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { type Company, Loaded } from '../AdminPage.tsx'
import { RowAction } from '../actions.tsx'
import styles from '../admin.module.css'
import type { AccountingSettings, Leaver, Retention } from '../types.ts'
import { type Reply, useAnswer } from '../useAnswer.ts'
import { useFormats } from '../useFormats.ts'
import { EraseDueDialog, EraseLeaverDialog } from './EraseDialogs.tsx'
import { HandOverDialog } from './HandOverDialog.tsx'
import { nameAndAddress } from './nameAndAddress.ts'
import { useCounts } from './useCounts.ts'

type Known = { retention: Retention; settings: AccountingSettings }

async function loadOldData(): Promise<Reply<Known>> {
  const [retention, settings] = await Promise.all([
    api.GET('/api/privacy/retention'),
    api.GET('/api/accounting-settings'),
  ])
  if (!retention.data || !settings.data) return { error: retention.error ?? settings.error }
  return { data: { retention: retention.data, settings: settings.data } }
}

type Open = 'due' | { action: LeaverAction; leaver: Leaver }
type LeaverAction = 'erase' | 'hand-over'

/** What the company still has and no longer has to keep, and whose data it can hand over. */
export function OldData({ company }: { company: Company }) {
  const { t } = useTranslation()
  const toast = useToast()
  const title = useId()
  const answer = useAnswer(loadOldData)
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)

  function done(message: string) {
    close()
    toast.show({ kind: 'success', message })
    void answer.reload()
  }

  /** Beside the answer and not in it: when the numbers cannot be loaded again, it still says what is gone. */
  function dialog() {
    if (open === null) return null
    if (open === 'due') {
      const due = answer.data?.retention ?? null
      return <EraseDueDialog companyId={company.id} due={due} onStale={answer.reload} onDone={done} onClose={close} />
    }
    const Dialog = open.action === 'erase' ? EraseLeaverDialog : HandOverDialog
    return <Dialog leaver={open.leaver} onDone={done} onClose={close} />
  }

  return (
    <section className={styles.oldData} aria-labelledby={title}>
      <h2 id={title} className={styles.sectionTitle}>
        {t('admin.oldData.title')}
      </h2>
      <Loaded answer={answer}>
        {({ retention, settings }) => (
          <>
            <Period company={company.name} settings={settings} years={retention.retentionYears} />
            {retention.retentionYears !== null && <PastPeriod due={retention} onErase={() => setOpen('due')} />}
            <Leavers
              company={company.name}
              leavers={retention.leavers}
              onAction={(action, leaver) => setOpen({ action, leaver })}
            />
          </>
        )}
      </Loaded>
      {dialog()}
    </section>
  )
}

type PeriodProps = {
  company: string
  settings: AccountingSettings
  /** The period in force, or null while there is none and nothing is erased. */
  years: number | null
}

/** How long the law of the country asks to keep a receipt, where that is written, and how long the company does. */
function Period({ company, settings, years }: PeriodProps) {
  const { t } = useTranslation()
  const formats = useFormats()
  const { retentionYears, sources } = settings.countryRules
  const laws = sources.filter(({ topic, confirmed }) => topic === 'retention' && confirmed)
  const country = formats.country(settings.country)
  const rules = <Link to={`${EXPENSE_PATHS.rules}#retention`}>{t('configure.rules.retention.title')}</Link>
  // We have no rules for the country, so there is only what the company entered.
  if (retentionYears === null || years === null) {
    return (
      <div className={styles.section}>
        <p>
          {years === null
            ? t('admin.oldData.period.none', { country })
            : t('admin.oldData.period.own', { company, country, count: years })}
        </p>
        <p>
          {t(years === null ? 'admin.oldData.period.whereToEnter' : 'admin.oldData.period.whereToChange')} {rules}
        </p>
      </div>
    )
  }
  return (
    <div className={styles.section}>
      <p>
        {t(laws.length > 0 ? 'admin.oldData.period.country' : 'admin.oldData.period.unconfirmed', {
          country,
          count: retentionYears,
        })}
      </p>
      {laws.length > 0 && (
        <p>
          {t('admin.oldData.period.source')}{' '}
          {laws.map(({ url }, index) => (
            <span key={url}>
              {index > 0 && ', '}
              <a href={url} target="_blank" rel="noreferrer">
                {new URL(url).hostname.replace(/^www\./, '')}
              </a>
            </span>
          ))}
        </p>
      )}
      <p>
        {years > retentionYears
          ? t('admin.oldData.period.longer', { company, count: years })
          : t('admin.oldData.period.same', { company })}{' '}
        {t('admin.oldData.period.where')} {rules}
      </p>
    </div>
  )
}

function PastPeriod({ due, onErase }: { due: Retention; onErase: () => void }) {
  const { t } = useTranslation()
  const formats = useFormats()
  const counts = useCounts()
  if (due.dueSince === null) return <p>{t('admin.oldData.due.nothing')}</p>
  return (
    <div className={styles.section}>
      <p>
        <strong>
          {t('admin.oldData.due.what', {
            what: counts.due(due),
            // Noon, so that the day is the same one wherever it is read.
            date: formats.day(`${due.dueSince}T12:00:00`),
          })}
        </strong>
      </p>
      {due.others > 0 && <p className={styles.muted}>{t('admin.oldData.due.others')}</p>}
      <div className={styles.buttons}>
        <Button variant="secondary" onClick={onErase}>
          {t('admin.oldData.erase')}
        </Button>
      </div>
    </div>
  )
}

type LeaversProps = {
  company: string
  leavers: Leaver[]
  onAction: (action: LeaverAction, leaver: Leaver) => void
}

/** Everyone who has left: what they never sent can go, and any of them can ask for their data. */
function Leavers({ company, leavers, onAction }: LeaversProps) {
  const { t } = useTranslation()
  const counts = useCounts()
  return (
    <div className={styles.section}>
      <h3 className={styles.settingTitle}>{t('admin.oldData.leavers.title')}</h3>
      {leavers.length === 0 ? (
        <p className={styles.muted}>{t('admin.oldData.leavers.nobody', { company })}</p>
      ) : (
        <>
          <p className={styles.muted}>{t('admin.oldData.leavers.text')}</p>
          <Table
            caption={t('admin.oldData.leavers.title')}
            hideCaption
            className={styles.lines}
            rows={leavers}
            rowKey={({ userId }) => userId}
            columns={[
              {
                id: 'name',
                header: t('admin.oldData.leavers.name'),
                cell: ({ name, email }) => (
                  <span className={`${styles.words} ${styles.person}`}>
                    <span>{name}</span>
                    <span className={styles.address}>{email}</span>
                  </span>
                ),
              },
              {
                id: 'unsent',
                header: t('admin.oldData.leavers.canGo'),
                cell: (leaver) => (
                  <span className={styles.words}>
                    {leaver.erasable ? counts.unsentOrSettings(leaver) : t('admin.oldData.leavers.nothing')}
                  </span>
                ),
              },
              {
                id: 'actions',
                header: t('admin.actions'),
                align: 'end',
                cell: (leaver) => (
                  <span className={styles.rowActions}>
                    <RowAction
                      aria-label={t('admin.oldData.leavers.downloadOf', { name: nameAndAddress(leaver) })}
                      onClick={() => onAction('hand-over', leaver)}
                    >
                      {t('admin.oldData.leavers.download')}
                    </RowAction>
                    {leaver.erasable && (
                      <RowAction
                        aria-label={t('admin.oldData.leavers.eraseOf', { name: nameAndAddress(leaver) })}
                        onClick={() => onAction('erase', leaver)}
                      >
                        {t('admin.oldData.erase')}
                      </RowAction>
                    )}
                  </span>
                ),
              },
            ]}
          />
        </>
      )}
    </div>
  )
}
