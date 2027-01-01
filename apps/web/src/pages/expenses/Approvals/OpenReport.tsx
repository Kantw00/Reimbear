import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button } from '../../../components/index.ts'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { Amount } from '../../../expenses/index.ts'
import { SentBackBefore } from '../../../expenses/SentBack/SentBackBefore.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import { ChevronLeftIcon } from '../../../icons/index.ts'
import styles from './Approvals.module.css'
import { CommentCount, Comments } from './Comments.tsx'
import { DecisionDialog } from './DecisionDialog.tsx'
import { ExpenseDetail, type Names } from './ExpenseDetail.tsx'
import { Flags, NotChecked } from './Flags.tsx'
import { Line, Lines } from './Line.tsx'
import { LinesOnTheirWay } from './LinesOnTheirWay.tsx'
import { focusLine, listKeys } from './listKeys.ts'
import {
  type Comment,
  type Decided,
  type Decision,
  decide,
  readReport,
  type SentExpense,
  sendComment,
  type Waiting,
  type WholeReport,
} from './reports.ts'
import { isUnchecked, useLooking } from './useLooking.ts'
import { nameOf, useWriting } from './writing.ts'

type OpenReportProps = {
  entry: Waiting
  isRefusing: boolean
  onRefusing: (isRefusing: boolean) => void
  onDecided: (decision: Decision, decided: Decided) => void
  /** What the list says is no longer so. */
  onStale: () => Promise<void>
}

/** What the server answers when the report is not what the person saw. */
const STALE = ['ALREADY_DECIDED', 'CHANGED_MEANWHILE', 'NOT_FOUND']

/** One that waits: its expenses, the receipt and the comments of the one that is open, and the decision. */
export function OpenReport({ entry, isRefusing, onRefusing, onDecided, onStale }: OpenReportProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const errorNow = useErrorText('readAgain')
  const { data: report, code, reload } = useApi(() => readReport(entry.id), [entry.id])
  const [isCorrecting, setCorrecting] = useState(false)
  const [reason, setReason] = useState('')
  const [sending, setSending] = useState<Decision | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const { expense, left, open, found } = useLooking(report)
  const asking = isRefusing ? 'refuse' : isCorrecting ? 'ask-correction' : null

  const warning = useRef<HTMLDivElement>(null)
  const isWarned = refusal !== null && asking === null
  // The button is at the lower edge, and the page can be anywhere: a second press must not come before this is seen.
  useEffect(() => {
    if (isWarned) warning.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isWarned])

  const refreshList = useEffectEvent(onStale)
  const version = report?.version
  // The list was read before the report: what it says of an older version stands in the title of the page.
  useEffect(() => {
    if (version !== undefined && version !== entry.version) void refreshList()
  }, [version, entry.version])

  function ask(action: typeof asking) {
    setRefusal(null)
    setCorrecting(action === 'ask-correction')
    onRefusing(action === 'refuse')
  }

  async function send(action: Decision, why?: string) {
    if (report === null || sending !== null) return
    setSending(action)
    if (asking === null) setRefusal(null)
    const answer = await decide(action, report, why)
    if (typeof answer !== 'string') {
      onRefusing(false)
      onDecided(action, answer)
      return
    }
    if (STALE.includes(answer)) {
      // What was written stays, for the moment when the person has read what changed.
      ask(null)
      await Promise.all([reload(), onStale()])
    }
    setRefusal(answer)
    setSending(null)
  }

  /** What was found in an expense is seen before the whole is approved. The answer is the expense that it leads to. */
  function approve(): string | null {
    const [next] = left
    if (next === undefined) void send('approve')
    else open(next.id)
    return next?.id ?? null
  }

  return (
    <>
      <Link to="?" className={styles.back}>
        <ChevronLeftIcon size={18} /> {t('approvals.open.back')}
      </Link>
      <WhoDecides entry={entry} report={report} />
      {isWarned && (
        <div ref={warning}>
          <Alert kind="danger">{errorNow(refusal)}</Alert>
        </div>
      )}
      {report === null && code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="quiet" onClick={() => void reload()}>
            {t('approvals.retry')}
          </Button>
        </Alert>
      )}
      {report === null && code === null && <LinesOnTheirWay />}
      {report !== null && (
        <>
          <Content
            report={report}
            expense={expense}
            found={found}
            onOpen={open}
            onApprove={() => {
              const next = approve()
              if (next !== null) focusLine(next)
            }}
            onRefuse={() => ask('refuse')}
            onQuestion={report.actions.includes('ask-correction') ? (text) => send('ask-correction', text) : null}
          />
          {report.actions.includes('approve') && (
            <Answer
              report={report}
              left={left.filter((one) => !isUnchecked(one)).length}
              unchecked={left.filter(isUnchecked).length}
              sending={asking === null ? sending : null}
              onApprove={approve}
              onAsk={ask}
            />
          )}
          {asking !== null && (
            <DecisionDialog
              key={asking}
              action={asking}
              report={report}
              reason={reason}
              onReason={setReason}
              isSending={sending !== null}
              code={refusal}
              onClose={() => ask(null)}
              onConfirm={(why) => void send(asking, why)}
            />
          )}
        </>
      )}
    </>
  )
}

/** For whom the person decides, and who has approved it before them. */
function WhoDecides({ entry, report }: { entry: Waiting; report: WholeReport | null }) {
  const { t } = useTranslation()
  const { day } = useWriting()
  const { actingFor, single } = entry
  const first = report?.approvals.find(
    ({ round, level, decision }) => round === report.round && level < report.level && decision === 'approved',
  )
  return (
    <>
      {actingFor && <Alert>{t('approvals.open.actingFor', { name: actingFor.name })}</Alert>}
      {report && <SentBackBefore report={report} dayOf={day} />}
      {first && (
        <Alert
          title={t(`approvals.${single ? 'expenseAlone' : 'report'}.first`, {
            name: first.by.name,
            day: day(first.at),
          })}
        >
          {t('approvals.open.secondNeeded')}
        </Alert>
      )}
    </>
  )
}

type AnswerProps = {
  report: WholeReport
  /** How many expenses with a flag were not looked at yet. */
  left: number
  /** How many others, of which a limit was not checked. */
  unchecked: number
  sending: Decision | null
  onApprove: () => void
  onAsk: (action: Exclude<Decision, 'approve'>) => void
}

/** The answer is always in reach, however long the receipt is. */
function Answer({ report, left, unchecked, sending, onApprove, onAsk }: AnswerProps) {
  const { t } = useTranslation()
  const bar = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', bar)
  return (
    <div ref={bar} className={styles.answer}>
      <p role="status" className={styles.left}>
        {left > 0
          ? t('approvals.open.left', { count: left })
          : unchecked > 0 && t('approvals.open.leftUnchecked', { count: unchecked })}
      </p>
      <Button
        loading={sending === 'approve'}
        onClick={({ detail }) => {
          // The second press of a double click would approve what the first one has just brought on the screen.
          if (detail < 2) onApprove()
        }}
      >
        {left > 0
          ? t('approvals.open.look')
          : unchecked > 0
            ? t('approvals.open.lookUnchecked')
            : t(`approvals.${report.single ? 'expenseAlone' : 'report'}.approve`)}
      </Button>
      <Button variant="secondary" onClick={() => onAsk('ask-correction')}>
        {t('approvals.decision.correct')}
      </Button>
      <Button variant="quiet" onClick={() => onAsk('refuse')}>
        {t('approvals.decision.refuse')}
      </Button>
    </div>
  )
}

type ContentProps = {
  report: WholeReport
  /** The one that is open. */
  expense: SentExpense | undefined
  found: RefObject<HTMLDivElement | null>
  onOpen: (id: string) => void
  onApprove: () => void
  onRefuse: () => void
  /** Sends the report back to its owner with a question, or null where the person cannot. */
  onQuestion: ((text: string) => Promise<void>) | null
}

function Content({ report, expense, found, onOpen, onApprove, onRefuse, onQuestion }: ContentProps) {
  const { t } = useTranslation()
  const { day, money } = useWriting()
  const { expenses, single, currency, total, totals } = report
  const names = useNames()
  /** What was written and not sent yet, by the expense that it is about. Under '', it is about the whole report. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  /** The last comment that was tried there. The same text keeps its id, so that a lost answer makes no second one. */
  const tried = useRef<Record<string, { id: string; text: string }>>({})
  /**
   * What the person wrote since the report was read. The report is not read again for a comment: another version would
   * take the place of the one that they decide on, without a word.
   */
  const [written, setWritten] = useState<readonly Comment[]>([])
  const commentsOf = ({ id, comments }: Pick<SentExpense, 'comments'> & { id: string | null }) => [
    ...comments,
    ...written.filter((one) => one.expenseId === id && !comments.some((known) => known.id === one.id)),
  ]
  const aboutWhole = commentsOf({ id: null, comments: report.comments })

  const canComment = report.actions.includes('comment')
  const commenting = (about?: string) => ({
    draft: drafts[about ?? ''] ?? '',
    onDraft: (text: string) => setDrafts((now) => ({ ...now, [about ?? '']: text })),
    onSend: canComment
      ? async (text: string) => {
          const last = tried.current[about ?? '']
          const id = last?.text === text ? last.id : crypto.randomUUID()
          tried.current[about ?? ''] = { id, text }
          const answer = await sendComment(report.id, id, text, about)
          if (typeof answer === 'string') return answer
          delete tried.current[about ?? '']
          setWritten((now) => [...now, answer])
          return null
        }
      : null,
  })

  return (
    <div className={styles.open} data-alone={single || undefined}>
      {!single && (
        // The keys are those of the lines, which can hold the focus.
        <section
          aria-label={t('approvals.open.expenses')}
          className={styles.expenses}
          onKeyDown={listKeys({ onApprove, onRefuse })}
        >
          <Lines compact label={t('approvals.open.list')}>
            {expenses.map((one) => (
              <Line
                key={one.id}
                id={one.id}
                name={nameOf(one)}
                current={one.id === expense?.id}
                onOpen={() => onOpen(one.id)}
                about={[one.spentOn && day(one.spentOn), names.category(one.categoryId)].filter(Boolean).join(', ')}
                marks={
                  one.findings.length > 0 ? (
                    <Flags found={one.findings} shown={1} />
                  ) : (
                    isUnchecked(one) && <NotChecked />
                  )
                }
                amount={
                  <Amount
                    amount={one.amount}
                    currency={one.currency}
                    companyAmount={one.companyAmount}
                    companyCurrency={currency}
                  />
                }
                end={<CommentCount count={commentsOf(one).length} />}
              />
            ))}
          </Lines>
          <div className={styles.total}>
            <span>{t('approvals.open.total')}</span>
            <span className={styles.totals}>
              <strong>{money(total, currency)}</strong>
              {totals
                .filter((part) => part.currency !== currency)
                .map((part) => (
                  <small key={part.currency}>
                    {t('approvals.open.including', { amount: money(part.amount, part.currency) })}
                  </small>
                ))}
            </span>
          </div>
        </section>
      )}
      {expense && (
        <ExpenseDetail
          key={expense.id}
          found={found}
          expense={expense}
          currency={currency}
          names={names}
          owner={report.owner.name}
          isAlone={single}
          onQuestion={onQuestion}
        >
          <Comments
            comments={single ? [...aboutWhole, ...commentsOf(expense)] : commentsOf(expense)}
            label={t('approvals.comments.about', { name: nameOf(expense) })}
            {...commenting(expense.id)}
          />
        </ExpenseDetail>
      )}
      {!single && (
        <section className={styles.whole} aria-labelledby="whole">
          <h2 id="whole">{t('approvals.open.whole')}</h2>
          <Comments comments={aboutWhole} label={t('approvals.open.writeWhole')} {...commenting()} />
        </section>
      )}
    </div>
  )
}

/** What the company says of its categories and projects. Without that, the page says nothing of them. */
function useNames(): Names {
  const { data: categories } = useApi(() => api.GET('/api/categories'), [])
  const { data: projects } = useApi(() => api.GET('/api/projects'), [])
  const categoryOf = (id: string | null) => categories?.categories.find((one) => one.id === id)
  return {
    category: (id) => categoryOf(id)?.name ?? null,
    needsAttendees: (id) => categoryOf(id)?.needsAttendees ?? false,
    project: (id) => projects?.projects.find((one) => one.id === id)?.name ?? null,
  }
}
