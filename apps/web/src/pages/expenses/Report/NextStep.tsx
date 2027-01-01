import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Stamp } from '../../../components/index.ts'
import { fitted } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { DeleteDialog, ExplainDialog, explanationKey, ReasonDialog, RenameDialog } from './dialogs.tsx'
import { editPath, reportPath } from './links.ts'
import { PutInReport } from './PutInReport.tsx'
import { RefusedItems } from './RefusedItems.tsx'
import styles from './Report.module.css'
import { isHeld, reachedAt, saidOf, sentBackBy, thingOf, type WholeReport, warnedBy } from './reportData.ts'
import type { Decision, ReportActions } from './useReportActions.ts'
import { useWords } from './words.ts'

type NextStepProps = {
  report: WholeReport
  /** Whether the person who looks at it is the one whose expenses these are. */
  isOwn: boolean
  actions: ReportActions
}

/** The total, what happens next, and what the person can do about it now: the server says what that is. */
export function NextStep({ report, isOwn, actions }: NextStepProps) {
  const { t } = useTranslation()
  const { money } = useWords()
  const panel = useRef<HTMLDivElement>(null)
  const { state, round, level, currency } = report
  const isAlone = report.single

  // The button that was pressed goes with the state it belonged to. The focus then goes to what replaced it.
  const stage = `${state} ${round} ${level}`
  const lastStage = useRef(stage)
  useEffect(() => {
    if (lastStage.current === stage) return
    lastStage.current = stage
    if (document.activeElement === document.body) panel.current?.focus()
  }, [stage])

  const isGiven = state === 'reimbursed'
  const isReversal = report.reversesId !== null
  // What was taken back is no longer money that the person gets.
  const isMoneyBack = isOwn && report.reversedBy === null
  const heading = isReversal ? 'deducted' : !isMoneyBack ? 'any' : isGiven ? 'youGot' : 'youGet'
  const sum = money(isReversal ? -report.total : report.total, currency)
  return (
    <div ref={panel} tabIndex={-1} className={styles.total}>
      {state === 'approved' && <Stamp size={72} className={styles.stamp} />}
      <h2>{t(`reports.total.${heading}`)}</h2>
      <p className={styles.sum} style={fitted(sum)}>
        {sum}
      </p>
      {!isAlone && report.totals.length > 0 && <Totals report={report} />}
      <Where report={report} isOwn={isOwn} />
      <Buttons report={report} actions={actions} />
    </div>
  )
}

/** What was paid in each currency, with what the company counts for it. */
function Totals({ report: { totals, expenses, currency } }: { report: WholeReport }) {
  const { t } = useTranslation()
  const { money } = useWords()
  const countedIn = (paidIn: string) =>
    expenses.reduce((sum, each) => sum + (each.currency === paidIn ? (each.companyAmount ?? 0) : 0), 0)
  return (
    <dl>
      {totals.map(({ currency: paidIn, amount }) => (
        <div key={paidIn}>
          <dt>{t('reports.total.paidIn', { currency: paidIn })}</dt>
          <dd>
            {money(amount, paidIn)}
            {paidIn !== currency && <small>{money(countedIn(paidIn), currency)}</small>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Who has it, and what is still to come. */
function Where({ report, isOwn }: { report: WholeReport; isOwn: boolean }) {
  const { t } = useTranslation()
  const { dayOf, people } = useWords()
  const { state, level, round, waitingFor, actions, expenses } = report
  const names = people(waitingFor)

  const approvals = report.approvals.filter((each) => each.round === round && each.decision === 'approved')
  const approved = approvals.map(({ by, actingFor }) =>
    actingFor
      ? t('reports.next.approvedFor', { name: by.name, other: actingFor.name })
      : t('reports.next.approvedBy', { name: by.name }),
  )

  function sentences(): (string | false)[] {
    if (report.asSentInRound !== null) return []
    if (state === 'draft') {
      if (!isOwn) return []
      if (expenses.length === 0) return [t('reports.next.empty')]
      // The reason stands above. What the rules hold back is said beside the button.
      return [
        sentBackBy(report) !== null && t('reports.next.back'),
        waitingFor.length === 0 ? t('reports.next.nobody') : t('reports.next.draft', { names }),
      ]
    }
    if (state === 'submitted') {
      const waits = level === 2 ? 'reports.next.second' : 'reports.next.sentTo'
      return [
        ...approved,
        waitingFor.length === 0 ? t('reports.next.nobody') : t(waits, { names }),
        actions.includes('withdraw') && t('reports.next.canWithdraw'),
      ]
    }
    if (state === 'approved') return [...approved, t('reports.next.approved')]
    const paidAt = reachedAt(report).reimbursed
    const day = paidAt === undefined ? '' : dayOf(paidAt)
    if (report.reversesId !== null) return [t(`reports.next.reversal.${state}`, { day })]
    const isReversed = report.reversedBy !== null
    if (state !== 'reimbursed') return [t(isReversed ? 'reports.next.reversed' : `reports.next.${state}`)]
    return [t(isReversed ? 'reports.next.reimbursedReversed' : 'reports.next.reimbursed', { day })]
  }

  return sentences().map((sentence) => sentence && <p key={sentence}>{sentence}</p>)
}

type Open = 'explain' | 'rename' | 'delete' | 'put-in' | Decision

function Buttons({ report, actions }: Pick<NextStepProps, 'report' | 'actions'>) {
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const navigate = useNavigate()
  const held = useId()
  const [open, setOpen] = useState<Open | null>(null)
  /** What was typed here. Until then, what was said the last time is proposed again. */
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map())
  const { busy, refused } = actions
  const close = () => setOpen(null)
  const may = (action: WholeReport['actions'][number]) => report.actions.includes(action)

  const thing = thingOf(report)
  const [expense] = report.expenses
  const isBlocked = report.expenses.some(isHeld)
  const toExplain = warnedBy(report.expenses)
  const explanations = new Map([...toExplain.map((each) => [explanationKey(each), saidOf(each)] as const), ...texts])
  const sendLabel = t(report.round > 1 ? 'reports.actions.sendAgain' : `reports.actions.send.${thing}`)
  const isBack = sentBackBy(report) !== null

  async function submit() {
    const said = toExplain.flatMap((each) => {
      const text = explanations.get(explanationKey(each))?.trim() ?? ''
      return text === '' ? [] : [{ expenseId: each.expense.id, kind: each.kind, text }]
    })
    await actions.submit(said)
    close()
  }

  /** A dialog that did what it was for closes itself. */
  const closing = async (answer: Promise<string | null>) => {
    const code = await answer
    if (code === null) close()
    return code
  }

  const isAccounting = may('correct') || may('return') || may('review') || may('reverse')
  return (
    <>
      {refused && (
        <Alert kind="danger" {...(refused.action === 'submit' && { title: t(`reports.notSent.${thing}`) })}>
          <p>{errorText(refused.code)}</p>
          <RefusedItems refused={refused} expenses={report.expenses} />
        </Alert>
      )}
      {may('submit') && isBlocked && <p id={held}>{t(`reports.next.held.${thing}`)}</p>}
      {may('submit') && report.single && expense && (
        <Button
          fullWidth
          variant={isBack || isBlocked ? 'primary' : 'secondary'}
          onClick={() => void navigate(editPath(expense))}
        >
          {t(isBack ? 'reports.actions.correct' : expense.trip ? 'reports.actions.editTrip' : 'reports.actions.edit')}
        </Button>
      )}
      {may('submit') && (
        <Button
          fullWidth
          variant={report.single && (isBack || isBlocked) ? 'secondary' : 'primary'}
          disabled={isBlocked}
          aria-describedby={isBlocked ? held : undefined}
          loading={busy === 'submit' && open === null}
          onClick={() => (toExplain.length > 0 ? setOpen('explain') : void submit())}
        >
          {sendLabel}
        </Button>
      )}
      {may('submit') && report.single && (
        <Button fullWidth variant="secondary" onClick={() => setOpen('put-in')}>
          {t('reports.actions.putIn')}
        </Button>
      )}
      {may('approve') && (
        <Button fullWidth loading={busy === 'approve'} onClick={() => void actions.approve()}>
          {t('reports.actions.approve')}
        </Button>
      )}
      {may('ask-correction') && (
        <Button fullWidth variant="secondary" onClick={() => setOpen('ask-correction')}>
          {t('reports.actions.ask-correction')}
        </Button>
      )}
      {may('refuse') && (
        <Button fullWidth variant="secondary" onClick={() => setOpen('refuse')}>
          {t('reports.actions.refuse')}
        </Button>
      )}
      {may('withdraw') && (
        <Button fullWidth variant="secondary" loading={busy === 'withdraw'} onClick={() => void actions.withdraw()}>
          {t(`reports.actions.withdraw.${thing}`)}
        </Button>
      )}
      {isAccounting && <GoButton to={EXPENSE_PATHS.review}>{t('reports.actions.review')}</GoButton>}
      {may('export') && <GoButton to={EXPENSE_PATHS.exports}>{t('reports.actions.exports')}</GoButton>}
      {may('reimburse') && <GoButton to={EXPENSE_PATHS.payments}>{t('reports.actions.payments')}</GoButton>}
      {(may('edit') || may('delete')) && (
        <div className={styles.quiet}>
          {may('edit') && (
            <Button variant="quiet" onClick={() => setOpen('rename')}>
              {t('reports.actions.rename')}
            </Button>
          )}
          {may('delete') && (
            <Button variant="quiet" onClick={() => setOpen('delete')}>
              {t('reports.actions.delete')}
            </Button>
          )}
        </div>
      )}

      {open === 'explain' && (
        <ExplainDialog
          toExplain={toExplain}
          texts={explanations}
          onWrite={(key, text) => setTexts(new Map(texts).set(key, text))}
          sendLabel={sendLabel}
          isSending={busy === 'submit'}
          onClose={close}
          onSend={() => void submit()}
        />
      )}
      {open === 'rename' && (
        <RenameDialog title={report.title} onClose={close} onAnswer={(title) => closing(actions.change({ title }))} />
      )}
      {open === 'delete' && (
        <DeleteDialog
          onClose={close}
          onAnswer={async () => {
            const code = await actions.remove()
            if (code === null) void navigate(EXPENSE_PATHS.home)
            return code
          }}
        />
      )}
      {open === 'put-in' && expense && (
        <PutInReport
          expenseId={expense.id}
          onClose={close}
          onDone={(id) => void navigate(reportPath(id), { replace: true })}
        />
      )}
      {(open === 'refuse' || open === 'ask-correction') && (
        <ReasonDialog
          action={open}
          owner={report.owner.name}
          onClose={close}
          onAnswer={(reason) => closing(actions.giveBack(open, reason))}
        />
      )}
    </>
  )
}

function GoButton({ to, children }: { to: string; children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <Button fullWidth variant="secondary" onClick={() => void navigate(to)}>
      {children}
    </Button>
  )
}
