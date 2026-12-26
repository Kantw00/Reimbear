import { type FormEvent, type ReactNode, useEffect, useEffectEvent, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Avatar, Button, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { CommentIcon } from './CommentIcon.tsx'
import styles from './Comments.module.css'
import type { Comment, WholeReport } from './reportData.ts'
import { TextArea } from './TextArea.tsx'
import { useWords } from './words.ts'

type CommentListProps = {
  comments: readonly Comment[]
  /** What a comment is about, above its text, where the list holds comments on several things. */
  about?: (comment: Comment) => ReactNode
}

function CommentList({ comments, about }: CommentListProps) {
  const { momentOf } = useWords()
  if (comments.length === 0) return null
  return (
    <ul className={styles.list}>
      {comments.map((comment) => (
        <li key={comment.id}>
          <Avatar name={comment.by.name} size="small" decorative />
          <div>
            {about?.(comment)}
            <strong>{comment.by.name}</strong> <small>{momentOf(comment.createdAt)}</small>
            <p>{comment.body}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

type CommentFieldProps = {
  label: string
  /** What is there already. A comment whose answer was lost can be among them. */
  comments: readonly Comment[]
  report: Pick<WholeReport, 'id' | 'single'>
  /** Without it, the comment is about the whole report. */
  expenseId?: string | undefined
  /** Shows the comment once the server has it, or why it was refused when that changed the report. */
  onSent: () => Promise<void>
}

/** A field to write one comment. It empties itself once the server has the comment, and keeps one that was refused. */
function CommentField({ label, comments, report, expenseId, onSent }: CommentFieldProps) {
  const { t } = useTranslation()
  const errorText = useErrorText(report.single ? 'oneExpense' : undefined, 'readAgain')
  const toast = useToast()
  const [text, setText] = useState('')
  /** The id of the last try, which stays for as long as the text does: a lost answer makes no second comment. */
  const [tried, setTried] = useState({ id: '', body: '' })
  const [isSending, setSending] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function send(event: FormEvent) {
    event.preventDefault()
    if (isSending || text.trim() === '') return
    setSending(true)
    const body = text.trim()
    const id = tried.body === body ? tried.id : crypto.randomUUID()
    setTried({ id, body })
    const { error } = await api.POST('/api/reports/{id}/comments', {
      params: { path: { id: report.id } },
      body: { id, body, ...(expenseId !== undefined && { expenseId }) },
    })
    if (error) setCode(codeOf(error))
    else finish()
    await onSent()
    setSending(false)
  }

  function finish() {
    setCode(null)
    setText('')
    setTried({ id: '', body: '' })
    toast.show({ kind: 'success', title: t('reports.told.commented'), message: t('reports.told.commentedText') })
  }

  // The answer was lost, and the comment is there all the same.
  const hasArrived = code !== null && text.trim() === tried.body && comments.some(({ id }) => id === tried.id)
  const arrive = useEffectEvent(finish)
  useEffect(() => {
    if (hasArrived) arrive()
  }, [hasArrived])

  return (
    <form className={styles.field} onSubmit={(event) => void send(event)}>
      <TextArea
        label={label}
        rows={2}
        maxLength={2000}
        value={text}
        error={code === null ? undefined : errorText(code)}
        onChange={(event) => setText(event.target.value)}
      />
      <Button
        type="submit"
        variant="secondary"
        className={styles.send}
        loading={isSending}
        disabled={text.trim() === ''}
      >
        {t('reports.comments.send')}
      </Button>
    </form>
  )
}

type CommentSignProps = { id: string; of: string; count: number; isOpen: boolean; onToggle: () => void }

/** The sign at the end of a line that opens the comments of its expense, with their number when there are some. */
export function CommentSign({ id, of: name, count, isOpen, onToggle }: CommentSignProps) {
  const { t } = useTranslation()
  return (
    <button
      id={id}
      type="button"
      className={styles.sign}
      aria-expanded={isOpen}
      aria-label={count === 0 ? t('reports.comments.add', { name }) : t('reports.comments.open', { name, count })}
      onClick={onToggle}
    >
      {count > 0 && <span>{count}</span>}
      <CommentIcon size={20} />
    </button>
  )
}

type ExpenseCommentsProps = {
  report: Pick<WholeReport, 'id' | 'single'>
  expenseId: string
  /** What the expense is called. */
  of: string
  comments: readonly Comment[]
  canWrite: boolean
  onSent: () => Promise<void>
}

/** The comments of one expense, where the expense is. */
export function ExpenseComments({ report, expenseId, of: name, comments, canWrite, onSent }: ExpenseCommentsProps) {
  const { t } = useTranslation()
  return (
    <section className={styles.thread} aria-label={t('reports.comments.on', { name })}>
      <CommentList comments={comments} />
      {canWrite && (
        <CommentField
          label={t('reports.comments.write', { name })}
          comments={comments}
          report={report}
          expenseId={expenseId}
          onSent={onSent}
        />
      )}
    </section>
  )
}

type ConversationProps = {
  report: WholeReport
  canWrite: boolean
  onSent: () => Promise<void>
  /** Goes to the line of an expense and opens its comments there. */
  onGo: (expenseId: string) => void
}

/** Everything that is said: about the report first, then about one expense or another, each with the way to it. */
export function Conversation({ report, canWrite, onSent, onGo }: ConversationProps) {
  const { t } = useTranslation()
  const { nameOf } = useWords()
  const whole = report.comments.filter(({ expenseId }) => expenseId === null)
  const left = report.comments.filter(({ expenseId }) => expenseId !== null)
  const names = new Map(report.expenses.map((expense) => [expense.id, nameOf(expense)]))
  const single = [...report.expenses.flatMap(({ comments }) => comments), ...left].sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : 1,
  )
  return (
    <section className={styles.conversation} aria-labelledby="comments">
      <h2 id="comments">{t('reports.comments.title')}</h2>
      {(canWrite || whole.length > 0) && <h3>{t('reports.comments.whole')}</h3>}
      <CommentList comments={whole} />
      {canWrite && (
        <CommentField label={t('reports.comments.writeWhole')} comments={whole} report={report} onSent={onSent} />
      )}
      {single.length > 0 && <h3>{t('reports.comments.each')}</h3>}
      <CommentList
        comments={single}
        about={({ expenseId }) => {
          const name = names.get(expenseId ?? '')
          if (expenseId === null || name === undefined) return <small>{t('reports.comments.left')}</small>
          return (
            <button type="button" className={styles.about} onClick={() => onGo(expenseId)}>
              {name}
            </button>
          )
        }}
      />
      {!canWrite && <Closed report={report} />}
    </section>
  )
}

/** The comments of an expense that was sent on its own: there is nothing else to talk about. */
export function SingleConversation({ report, canWrite, onSent }: Omit<ConversationProps, 'onGo'>) {
  const { t } = useTranslation()
  const [expense] = report.expenses
  const comments = [...report.comments, ...(expense?.comments ?? [])]
  return (
    <section className={styles.conversation} aria-labelledby="comments">
      <h2 id="comments">{t('reports.comments.title')}</h2>
      <CommentList comments={comments} />
      {canWrite && (
        <CommentField
          label={t('reports.comments.write', { name: t('reports.comments.thisExpense') })}
          comments={comments}
          report={report}
          expenseId={expense?.id}
          onSent={onSent}
        />
      )}
      {!canWrite && <Closed report={report} />}
    </section>
  )
}

function Closed({ report }: { report: WholeReport }) {
  const { t } = useTranslation()
  if (report.state !== 'reimbursed') return null
  return <p className={styles.closed}>{t('reports.comments.closed')}</p>
}
