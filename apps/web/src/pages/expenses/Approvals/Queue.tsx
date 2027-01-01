import { type Dispatch, Fragment, type SetStateAction, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { classNames } from '../../../components/classNames.ts'
import { Badge, Button, Checkbox, useToast, VisuallyHidden } from '../../../components/index.ts'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { Amount } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Approvals.module.css'
import { Flags, NotChecked } from './Flags.tsx'
import lineStyles from './Line.module.css'
import { Line, Lines } from './Line.tsx'
import { focusLine, listKeys } from './listKeys.ts'
import { approveTogether, isSameVersion, needsLook, type Version, type Waiting } from './reports.ts'
import { useWriting } from './writing.ts'

/** One that was not approved with the others, as it was when that was asked, and the code that says why. */
export type Failure = { report: Waiting; code: string }

type QueueProps = {
  reports: readonly Waiting[]
  /** What was ticked, in the version that it had. */
  ticked: readonly Version[]
  onTick: Dispatch<SetStateAction<readonly Version[]>>
  failures: readonly Failure[]
  onAnswered: (approved: readonly Waiting[], failures: readonly Failure[]) => void
  onOpen: (id: string, refuse: boolean) => void
  /** Puts the focus at the start of the page, when what had it is gone. */
  onFocusLost: () => void
}

export const addressOf = (id: string) => `?${new URLSearchParams({ report: id })}`

/** What waits, to approve together where nothing was found and one by one where something was. */
export function Queue({ reports, ticked, onTick, failures, onAnswered, onOpen, onFocusLost }: QueueProps) {
  const { t } = useTranslation()
  const { money, countOf } = useWriting()
  const errorText = useErrorText()
  const toast = useToast()
  const [isSending, setSending] = useState(false)

  const ready = reports.filter((report) => !needsLook(report))
  const flagged = reports.filter(needsLook)
  // Decided by someone else in the meantime: the reason has to stay where the person looks for it.
  const gone = failures.filter(({ report }) => !reports.some(({ id }) => id === report.id))
  const isTicked = (report: Waiting) => ticked.some((one) => isSameVersion(one, report))
  const chosen = ready.filter(isTicked)
  const together = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', together, chosen.length > 0)
  const totalOf = (some: readonly Waiting[]) =>
    money(
      some.reduce((sum, { total }) => sum + total, 0),
      some[0]?.currency ?? '',
    )

  async function approve(asked: readonly Waiting[]): Promise<boolean> {
    if (isSending) return false
    setSending(true)
    const { results, problem } = await approveTogether(asked)
    setSending(false)
    const approved = asked.filter(({ id }) => results.get(id) === null)
    const failed = asked.flatMap((report) => {
      const code = results.get(report.id)
      return typeof code === 'string' ? [{ report, code }] : []
    })
    onTick((now) => now.filter(({ id }) => !results.has(id)))
    onAnswered(approved, failed)
    if (problem !== null) toast.show({ kind: 'danger', message: errorText(problem) })
    if (failed.length > 0) {
      const message = t('approvals.queue.partlyText', { count: failed.length })
      toast.show({ kind: 'warning', title: t('approvals.queue.partly'), message })
    } else if (approved.length > 0) {
      const message = t('approvals.queue.approvedText', { what: countOf(approved), total: totalOf(approved) })
      toast.show({ kind: 'success', title: t('approvals.queue.approved'), message })
    }
    return results.size > 0
  }

  const onKeyDown = listKeys({
    onApprove: (id, next) => {
      const report = reports.find((one) => one.id === id)
      if (report === undefined || isSending) return
      if (needsLook(report)) onOpen(id, false)
      else {
        if (next !== null) focusLine(next)
        void approve([report]).then((isAnswered) => {
          if (isAnswered && next === null) onFocusLost()
        })
      }
    },
    onRefuse: (id) => onOpen(id, true),
  })

  const lineOf = (report: Waiting, isGone = false) => (
    <QueueLine
      key={report.id}
      report={report}
      code={failures.find((failure) => failure.report.id === report.id)?.code ?? null}
      isGone={isGone}
      hasChanged={!isTicked(report) && ticked.some(({ id }) => id === report.id)}
      ticked={isTicked(report)}
      onTick={
        needsLook(report) || isGone
          ? null
          : (isOn) => onTick((now) => [...now.filter(({ id }) => id !== report.id), ...(isOn ? [report] : [])])
      }
    />
  )

  return (
    // The keys are those of the lines, which can hold the focus.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above
    <div className={styles.queue} onKeyDown={onKeyDown}>
      {ready.length + gone.length > 0 && flagged.length > 0 && (
        <p>
          <a href="#flagged">{t('approvals.queue.flaggedBelow', { what: countOf(flagged) })}</a>
        </p>
      )}
      {ready.length + gone.length > 0 && (
        <section className={styles.section} aria-labelledby="ready">
          <div>
            <h2 id="ready">{t('approvals.queue.ready')}</h2>
            <p className={styles.muted}>{t('approvals.queue.readyHelp')}</p>
          </div>
          <div>
            {ready.length > 1 && (
              <Checkbox
                className={styles.all}
                label={t('approvals.queue.all')}
                checked={chosen.length === ready.length}
                onChange={(event) => onTick(event.target.checked ? ready : [])}
              />
            )}
            <Lines label={t('approvals.queue.ready')}>
              {ready.map((report) => lineOf(report))}
              {gone.map(({ report }) => lineOf(report, true))}
            </Lines>
          </div>
          {ready.length > 0 && (
            <div ref={together} className={styles.together} data-sticks={chosen.length > 0 || undefined}>
              <Button
                className={styles.approve}
                disabled={chosen.length === 0}
                loading={isSending}
                onClick={() => {
                  void approve(chosen).then((isAnswered) => {
                    if (isAnswered) onFocusLost()
                  })
                }}
              >
                {chosen.length === 0
                  ? t('approvals.queue.approve')
                  : t('approvals.queue.approveChosen', { what: countOf(chosen) })}
              </Button>
              <p role="status">
                {chosen.length === 0 ? t('approvals.queue.none') : t('approvals.queue.sum', { total: totalOf(chosen) })}
              </p>
            </div>
          )}
        </section>
      )}
      {flagged.length > 0 && (
        <section className={styles.section} aria-labelledby="flagged">
          <div>
            <h2 id="flagged" tabIndex={-1}>
              {t('approvals.queue.flagged')}
            </h2>
            <p className={styles.muted}>
              {t(`approvals.queue.${flagged.some(({ notChecked }) => notChecked) ? 'uncheckedHelp' : 'flaggedHelp'}`)}
            </p>
          </div>
          <Lines label={t('approvals.queue.flagged')}>{flagged.map((report) => lineOf(report))}</Lines>
        </section>
      )}
      <p className={styles.keys}>{t('approvals.queue.keys')}</p>
    </div>
  )
}

type QueueLineProps = {
  report: Waiting
  /** Why it was not approved with the others. */
  code: string | null
  /** It waits for this person no more. */
  isGone: boolean
  /** It was ticked, and is another version since. */
  hasChanged: boolean
  ticked: boolean
  onTick: ((ticked: boolean) => void) | null
}

function QueueLine({ report, code, isGone, hasChanged, ticked, onTick }: QueueLineProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { id, title, findings, actingFor, level, notChecked } = report
  const about = useAbout()
  const hasMarks = findings.length > 0 || actingFor !== null || level === 2 || notChecked
  return (
    <Line
      id={id}
      name={title}
      to={isGone ? undefined : addressOf(id)}
      about={about(report)}
      tick={
        onTick && (
          <Checkbox
            className={lineStyles.tick}
            checked={ticked}
            onChange={(event) => onTick(event.target.checked)}
            label={<VisuallyHidden>{t('approvals.queue.select', { name: title })}</VisuallyHidden>}
          />
        )
      }
      marks={
        hasMarks && (
          <>
            {actingFor && (
              <Badge className={classNames(lineStyles.flag, lineStyles.acting)} title={actingFor.name}>
                {t('approvals.queue.actingFor', { name: actingFor.name })}
              </Badge>
            )}
            {level === 2 && (
              <Badge tone="accent" className={lineStyles.flag}>
                {t('approvals.queue.second')}
              </Badge>
            )}
            <Flags found={findings} />
            {notChecked && <NotChecked />}
          </>
        )
      }
      amount={<Total report={report} />}
    >
      {code !== null && <p className={styles.failed}>{errorText(code)}</p>}
      {hasChanged && <p className={styles.failed}>{t('approvals.queue.changed')}</p>}
    </Line>
  )
}

/** What the report comes to and, under it, what was paid in other currencies: all of it in one, or a part in each. */
function Total({ report: { total, currency, totals } }: { report: Waiting }) {
  const { t } = useTranslation()
  const { money } = useWriting()
  const isOther = (part: { currency: string }) => part.currency !== currency
  return (
    <span className={styles.totals}>
      <Amount amount={total} currency={currency} />
      {totals.filter(isOther).map((part) => {
        const amount = money(part.amount, part.currency)
        return (
          <Fragment key={part.currency}>
            {' '}
            <small>{totals.length === 1 ? amount : t('approvals.open.including', { amount })}</small>
          </Fragment>
        )
      })}
    </span>
  )
}

/** Who sent it, how much it holds and when it was sent. An expense on its own is not called a report. */
export function useAbout(): (report: Waiting) => string {
  const { t } = useTranslation()
  const { day } = useWriting()
  return ({ owner: { name }, single, count, submittedAt }) => {
    const words = { name, day: day(submittedAt) }
    return single ? t('approvals.queue.aboutSingle', words) : t('approvals.queue.about', { ...words, count })
  }
}
