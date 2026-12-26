import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { PATHS } from '../../../app/paths.ts'
import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from '../admin.module.css'
import type { Leaver, Retention } from '../types.ts'
import { type Erased, eraseInBatches } from './eraseInBatches.ts'
import { nameAndAddress } from './nameAndAddress.ts'
import { type Proof, ProvenDialog } from './ProvenDialog.tsx'
import { useCounts } from './useCounts.ts'

/** What goes, what stays, and that nobody can bring it back. */
function Consequences({ of }: { of: 'dueDialog' | 'leaverDialog' }) {
  const { t } = useTranslation()
  return (
    <>
      <dl className={styles.facts}>
        <dt>{t('admin.oldData.erased')}</dt>
        <dd>{t(`admin.oldData.${of}.erased`)}</dd>
        <dt>{t('admin.oldData.kept')}</dt>
        <dd>{t(`admin.oldData.${of}.kept`)}</dd>
      </dl>
      <p>
        <strong>{t('admin.oldData.forGood')}</strong>
      </p>
    </>
  )
}

type EraseDueProps = {
  companyId: string
  /** What there is to erase now, or null when that could not be loaded again. */
  due: Retention | null
  /** Loads the numbers of the page again. */
  onStale: () => Promise<void>
  onDone: (message: string) => unknown
  onClose: () => void
}

const NONE: Erased = { reports: 0, expenses: 0, receipts: 0 }
const sum = (one: Erased, other: Erased): Erased => ({
  reports: one.reports + other.reports,
  expenses: one.expenses + other.expenses,
  receipts: one.receipts + other.receipts,
})
const hasAny = ({ reports, expenses, receipts }: Erased) => reports + expenses + receipts > 0

/** Erases what is past its period, in as many batches as it takes. To close it meanwhile stops it after its batch. */
export function EraseDueDialog({ companyId, due, onStale, onDone, onClose }: EraseDueProps) {
  const { t } = useTranslation()
  const counts = useCounts()
  /** How many reports the erasure began with and how many are gone, or null while none is under way. */
  const [run, setRun] = useState<{ total: number; gone: number } | null>(null)
  /** What is gone although an erasure did not come to its end. Nobody can bring it back, so the dialog says it. */
  const [gone, setGone] = useState(NONE)
  const [isStopping, setStopping] = useState(false)
  const [isChanged, setChanged] = useState(false)
  const stopped = useRef(false)
  useEffect(() => {
    stopped.current = false
    // Nobody watches it any more.
    return () => {
      stopped.current = true
    }
  }, [])
  const isLeft = due !== null && due.reports + due.others > 0

  async function erase(confirmed: Retention, proof: Proof) {
    const total = confirmed.reports
    stopped.current = false
    setChanged(false)
    setStopping(false)
    setRun({ total, gone: 0 })
    const { gone: goneNow, error } = await eraseInBatches(companyId, confirmed, {
      proof,
      onBatch: ({ reports }) => setRun({ total, gone: reports }),
      isStopped: () => stopped.current,
    })
    const goneSoFar = sum(gone, goneNow)
    // Whatever the refusal, the numbers can be others: of a batch without an answer, nobody knows whether it went.
    if (error !== undefined) await onStale()
    setGone(goneSoFar)
    setRun(null)
    return error === undefined ? { data: goneSoFar } : { error }
  }

  function refused(error: unknown): boolean {
    const hasChanged = codeOf(error) === 'CHANGED_MEANWHILE'
    setChanged(hasChanged)
    return hasChanged
  }

  /** What is in no report can be a bank account or a vehicle, which the server does not count. */
  function whatIsDone(gone: Erased | undefined): string {
    if (!gone || !hasAny(gone)) return t('admin.oldData.dueDialog.doneRest')
    return t('admin.oldData.dueDialog.done', { what: counts.unsent(gone) })
  }

  function whatIsLeft(): string {
    if (due === null) return t('admin.oldData.dueDialog.notLoaded')
    return isLeft ? t('admin.oldData.dueDialog.text', { what: counts.due(due) }) : t('admin.oldData.due.nothing')
  }

  function stop() {
    stopped.current = true
    setStopping(true)
  }

  return (
    <ProvenDialog<Erased>
      title={t('admin.oldData.dueDialog.title')}
      description={whatIsLeft()}
      action={t('admin.oldData.dueDialog.action')}
      danger
      disabled={!isLeft && run === null}
      returnTo={PATHS.companySettings}
      send={(proof) => due && erase(due, proof)}
      onRefused={refused}
      onDone={(gone) => onDone(whatIsDone(gone))}
      onClose={run === null ? onClose : stop}
    >
      <Consequences of="dueDialog" />
      {run === null && hasAny(gone) && (
        <Alert kind="warning">{t('admin.oldData.dueDialog.alreadyGone', { what: counts.unsent(gone) })}</Alert>
      )}
      {isChanged && isLeft && <Alert kind="warning">{t('admin.oldData.dueDialog.changed')}</Alert>}
      {run && <Progress {...run} isStopping={isStopping} />}
    </ProvenDialog>
  )
}

function Progress({ total, gone, isStopping }: { total: number; gone: number; isStopping: boolean }) {
  const { t } = useTranslation()
  const text = t('admin.oldData.dueDialog.progress', { gone, count: total })
  return (
    <div className={styles.progress}>
      <progress aria-label={text} {...(total > 0 && { max: total, value: gone })} />
      <p role="status">{isStopping ? t('admin.oldData.dueDialog.stopping') : text}</p>
    </div>
  )
}

type LeaverDialogProps = { leaver: Leaver; onDone: (message: string) => unknown; onClose: () => void }

/** Erases at once what someone who has left never sent. */
export function EraseLeaverDialog({ leaver, onDone, onClose }: LeaverDialogProps) {
  const { t } = useTranslation()
  const counts = useCounts()
  const { userId } = leaver
  const name = nameAndAddress(leaver)
  return (
    <ProvenDialog
      title={t('admin.oldData.leaverDialog.title', { name })}
      description={counts.unsentOrSettings(leaver)}
      action={t('admin.oldData.dueDialog.action')}
      danger
      returnTo={PATHS.companySettings}
      send={(proof) => api.POST('/api/privacy/erase', { body: { userId, ...proof } })}
      onDone={() => onDone(t('admin.oldData.leaverDialog.done', { name }))}
      onClose={onClose}
    >
      <Consequences of="leaverDialog" />
    </ProvenDialog>
  )
}
