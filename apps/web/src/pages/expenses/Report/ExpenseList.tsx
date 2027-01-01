import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog } from '../../../components/index.ts'
import { Findings } from '../../../expenses/index.ts'
import { useListOf } from '../../../expenses/lastList.ts'
import { missingIn } from '../../../expenses/policy/answer.ts'
import { Unchecked } from '../../../expenses/policy/Unchecked.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import { AddExpenses } from './AddExpenses.tsx'
import { CommentSign, ExpenseComments } from './Comments.tsx'
import { ExpenseFacts, type Names } from './ExpenseFacts.tsx'
import { ExpenseLine, Lines } from './ExpenseLine.tsx'
import { editPath } from './links.ts'
import { Receipt } from './Receipt.tsx'
import styles from './Report.module.css'
import type { ReportExpense, WholeReport } from './reportData.ts'
import type { ReportActions } from './useReportActions.ts'
import { useWords } from './words.ts'

type ExpenseListProps = {
  report: WholeReport
  /** Whether its reader is its owner. */
  isOwn: boolean
  names: Names
  actions: ReportActions
  canWrite: boolean
  /** The expense whose comments are open under its line. */
  talking: string | null
  onTalk: (expenseId: string | null) => void
  signOf: (expenseId: string) => string
  onSent: () => Promise<void>
}

/** The expenses of a report, one per line. A press opens the receipt; the sign at the end, the comments. */
export function ExpenseList(props: ExpenseListProps) {
  const { report, isOwn, names, actions, canWrite, talking, onTalk, signOf, onSent } = props
  const { t } = useTranslation()
  const { nameOf } = useWords()
  const [openId, setOpenId] = useState<string | null>(null)
  const [isAdding, setAdding] = useState(false)
  const { expenses, currency } = report
  const canEdit = report.actions.includes('edit')
  const open = expenses.find(({ id }) => id === openId)
  const title = useRef<HTMLHeadingElement>(null)
  useListOf(
    expenses.map(({ id }) => id),
    title,
  )

  return (
    <section className={styles.section} aria-labelledby="expenses">
      <div className={styles.sectionHead}>
        <h2 id="expenses" ref={title} tabIndex={-1}>
          {t('reports.list.title')}
        </h2>
        {expenses.length > 0 && <small>{t(`reports.list.${canEdit ? 'canEdit' : 'canSee'}`)}</small>}
      </div>
      {expenses.length === 0 ? (
        <p>{t('reports.list.empty')}</p>
      ) : (
        <Lines label={t('reports.list.label')}>
          {expenses.map((expense) => {
            const { id, comments } = expense
            const name = nameOf(expense)
            const isTalking = talking === id
            return (
              <ExpenseLine
                key={id}
                expense={expense}
                names={names}
                currency={currency}
                onOpen={() => setOpenId(id)}
                end={
                  (canWrite || comments.length > 0) && (
                    <CommentSign
                      id={signOf(id)}
                      of={name}
                      count={comments.length}
                      isOpen={isTalking}
                      onToggle={() => onTalk(isTalking ? null : id)}
                    />
                  )
                }
              >
                {isTalking && (
                  <ExpenseComments
                    report={report}
                    expenseId={id}
                    of={name}
                    comments={comments}
                    canWrite={canWrite}
                    onSent={onSent}
                  />
                )}
              </ExpenseLine>
            )
          })}
        </Lines>
      )}
      {canEdit && (
        <div>
          <Button variant="secondary" onClick={() => setAdding(true)}>
            {t('reports.actions.add')}
          </Button>
        </div>
      )}
      {open && (
        <ExpenseDialog
          expense={open}
          names={names}
          currency={currency}
          isOwn={isOwn}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
          onRemove={() => actions.change({ remove: [open.id] })}
        />
      )}
      {isAdding && (
        <AddExpenses
          reportId={report.id}
          names={names}
          currency={currency}
          onClose={() => setAdding(false)}
          onAdd={async (add) => {
            const code = await actions.change({ add })
            if (code === null) setAdding(false)
            return code
          }}
        />
      )}
    </section>
  )
}

type ExpenseDialogProps = {
  expense: ReportExpense
  names: Names
  currency: string
  isOwn: boolean
  canEdit: boolean
  onClose: () => void
  /** Takes the expense out of the report. Gives the code of a refusal. */
  onRemove: () => Promise<string | null>
}

/** One expense of the report, with its receipt. */
function ExpenseDialog(props: ExpenseDialogProps) {
  const { expense, names, currency, isOwn, canEdit, onClose, onRemove } = props
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const { money, nameOf } = useWords()
  const navigate = useNavigate()
  const [isRemoving, setRemoving] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const unchecked = missingIn(expense.policy)

  async function remove() {
    setRemoving(true)
    const refused = await onRemove()
    // Once it has left, the report no longer holds it, and this dialog is gone.
    setCode(refused)
    setRemoving(false)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={nameOf(expense)}
      {...(expense.companyAmount !== null && { description: money(expense.companyAmount, currency) })}
      actions={
        canEdit && (
          <>
            <Button variant="quiet" loading={isRemoving} onClick={() => void remove()}>
              {t('reports.actions.remove')}
            </Button>
            <Button onClick={() => void navigate(editPath(expense))}>
              {t(expense.trip ? 'reports.actions.editTrip' : 'reports.actions.edit')}
            </Button>
          </>
        )
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      <Findings findings={expense.findings} />
      {unchecked.length > 0 && <Unchecked facts={unchecked} />}
      <div className={styles.inDialog}>
        <Receipt expense={expense} />
      </div>
      <ExpenseFacts expense={expense} names={names} currency={currency} isOwn={isOwn} />
    </Dialog>
  )
}
