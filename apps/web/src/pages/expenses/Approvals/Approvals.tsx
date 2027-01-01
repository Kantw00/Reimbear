import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { approvalsChanged } from '../../../app/slots/useApprovalsWaiting.ts'
import { Alert, Button, EmptyState, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Approvals.module.css'
import { LinesOnTheirWay } from './LinesOnTheirWay.tsx'
import { focusLine } from './listKeys.ts'
import { OpenReport } from './OpenReport.tsx'
import { addressOf, type Failure, Queue, useAbout } from './Queue.tsx'
import {
  type Decided,
  type Decision,
  everyWaiting,
  isSameVersion,
  needsLook,
  type Version,
  type Waiting,
} from './reports.ts'
import { useWriting } from './writing.ts'

/** What waits, in the order in which it is shown. */
const inOrder = (reports: readonly Waiting[]) => [
  ...reports.filter((report) => !needsLook(report)),
  ...reports.filter(needsLook),
]

/** What waits for the decision of a manager: the list, and the one that the address names, open. */
export function Approvals() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const about = useAbout()
  const { money } = useWriting()
  const navigate = useNavigate()
  const { search } = useLocation()
  const openId = new URLSearchParams(search).get('report')

  const { data, code, loading, reload } = useApi(everyWaiting, [])
  /** What the person approved or sent back, which leaves the list before the server is asked again. */
  const [answered, setAnswered] = useState<readonly Version[]>([])
  /** A tick is about what the line said then, not about what its owner makes of it later. */
  const [ticked, setTicked] = useState<readonly Version[]>([])
  const [failures, setFailures] = useState<readonly Failure[]>([])
  const [refusing, setRefusing] = useState<string | null>(null)
  const reports =
    data === null ? null : inOrder(data.filter((report) => !answered.some((one) => isSameVersion(one, report))))
  // One that was just decided stays open until the address names the next one.
  const open = data?.find(({ id }) => id === openId)

  const heading = useRef<HTMLHeadingElement>(null)
  const shownId = open?.id ?? null
  const isKnown = reports !== null
  const lastShown = useRef<string | null | undefined>(undefined)
  // The page changes without being loaded: the focus goes to what is new, or back to the line that was open.
  useEffect(() => {
    if (!isKnown) return
    const left = lastShown.current
    lastShown.current = shownId
    if (left === undefined || left === shownId) return
    if (shownId === null) setRefusing(null)
    if (shownId !== null || left === null || !focusLine(left)) heading.current?.focus()
  }, [shownId, isKnown])

  function settle(done: readonly Waiting[]) {
    setAnswered((now) => [...now, ...done])
    approvalsChanged()
    void reload()
  }

  function onDecided(report: Waiting, decision: Decision, { state }: Decided) {
    const all = reports ?? []
    const next = all[all.indexOf(report) + 1] ?? all.find((one) => one !== report)
    settle([report])
    setTicked((now) => now.filter(({ id }) => id !== report.id))
    setFailures([])
    void navigate(next ? addressOf(next.id) : '?', { replace: true })

    const words = report.single ? 'expenseAlone' : 'report'
    const total = money(report.total, report.currency)
    const { name } = report.owner
    const [title, message] = {
      approve: [
        t(`approvals.${words}.approved`),
        t(state === 'submitted' ? 'approvals.decision.toSecond' : 'approvals.decision.toAccounting', { total }),
      ],
      refuse: [t(`approvals.${words}.refused`), t('approvals.decision.hasReason', { name })],
      'ask-correction': [t('approvals.decision.sentBack'), t('approvals.decision.hasMessage', { name })],
    }[decision] as [string, string]
    toast.show({ kind: 'success', title, message })
  }

  function content() {
    if (reports === null) {
      if (loading || code === null) return <LinesOnTheirWay />
      return (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="quiet" onClick={() => void reload()}>
            {t('approvals.retry')}
          </Button>
        </Alert>
      )
    }
    if (open !== undefined) {
      return (
        <OpenReport
          key={open.id}
          entry={open}
          isRefusing={refusing === open.id}
          onRefusing={(isOn) => setRefusing(isOn ? open.id : null)}
          onDecided={(decision, decided) => onDecided(open, decision, decided)}
          onStale={async () => {
            approvalsChanged()
            await reload()
          }}
        />
      )
    }
    return (
      <>
        {openId !== null && <Alert kind="warning">{t('approvals.gone')}</Alert>}
        {reports.length === 0 && failures.length === 0 ? (
          <EmptyState illustration="approved" title={t('approvals.queue.emptyTitle')}>
            {t('approvals.queue.emptyText')}
          </EmptyState>
        ) : (
          <Queue
            reports={reports}
            ticked={ticked}
            onTick={setTicked}
            failures={failures}
            onAnswered={(approved, failed) => {
              setFailures(failed)
              settle(approved)
            }}
            onOpen={(id, refuse) => {
              setRefusing(refuse ? id : null)
              void navigate(addressOf(id))
            }}
            onFocusLost={() => heading.current?.focus()}
          />
        )}
      </>
    )
  }

  const title = open?.title ?? t('shell.pages.approvals')
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.titles}>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {open && <p>{about(open)}</p>}
      </div>
      {content()}
    </div>
  )
}
