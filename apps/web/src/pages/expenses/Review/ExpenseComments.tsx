import { type KeyboardEvent, useRef, useState } from 'react'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Avatar, Button, Spinner } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './ExpenseComments.module.css'
import { addComment, commentsOn } from './reportComments.ts'
import { TextArea } from './TextArea.tsx'

type ExpenseCommentsProps = {
  reportId: string
  expenseId: string
  /** The expense in words. */
  of: string
  /** Once it is reimbursed, nothing is added any more. */
  closed: boolean
  onClose: () => void
}

/** What people wrote about one expense, under its line, with a field to answer. */
export function ExpenseComments({ reportId, expenseId, of, closed, onClose }: ExpenseCommentsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const { data, code, loading, reload } = useApi(() => commentsOn(reportId, expenseId), [reportId, expenseId])
  const [added, setAdded] = useState<NonNullable<typeof data>>([])
  const [text, setText] = useState('')
  const [isSending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const writing = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  async function send() {
    setSending(true)
    const { data: comment, error } = await addComment(reportId, expenseId, text.trim())
    setSending(false)
    setRefusal(error === undefined ? null : codeOf(error))
    if (!comment) return
    setAdded((now) => [...now, comment])
    setText('')
    // Without a text its button is disabled, and would lose the focus.
    if (writing.current?.contains(document.activeElement)) field.current?.focus()
  }

  const comments = [...(data ?? []), ...added.filter(({ id }) => !data?.some((known) => known.id === id))]
  return (
    <section
      className={styles.thread}
      aria-label={t('accounting.review.commentsOn', { name: of })}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      {loading && data === null && <Spinner />}
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <button type="button" className={styles.again} onClick={() => void reload()}>
            {t('accounting.review.retry')}
          </button>
        </Alert>
      )}
      {data !== null && comments.length === 0 && <p>{t('accounting.review.noComment')}</p>}
      {comments.length > 0 && (
        <ul>
          {comments.map(({ id, by, body, createdAt }) => (
            <li key={id}>
              <Avatar name={by.name} size="small" decorative />
              <div>
                <strong>{by.name}</strong> <small>{writeDay(createdAt, locale)}</small>
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!closed && (
        <div ref={writing} className={styles.write}>
          <TextArea
            ref={field}
            label={t('accounting.review.writeAbout', { name: of })}
            rows={2}
            maxLength={2000}
            error={refusal === null ? undefined : errorText(refusal)}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            variant="secondary"
            className={styles.send}
            disabled={text.trim() === ''}
            loading={isSending}
            onClick={() => void send()}
          >
            {t('accounting.review.sendComment')}
          </Button>
        </div>
      )}
    </section>
  )
}
