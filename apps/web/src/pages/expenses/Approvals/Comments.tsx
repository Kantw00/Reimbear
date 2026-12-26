import { type FormEvent, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Avatar, Button, useToast, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Icon } from '../../../icons/Icon.tsx'
import styles from './Comments.module.css'
import lineStyles from './Line.module.css'
import type { Comment } from './reports.ts'
import { TextArea } from './TextArea.tsx'
import { useWriting } from './writing.ts'

type CommentsProps = {
  comments: readonly Comment[]
  /** The label of the field: what the comment is about. */
  label: string
  /** What was written and not sent yet. */
  draft: string
  onDraft: (text: string) => void
  /** Sends the comment, and answers null once it is on the page, or the code of the refusal. */
  onSend: ((text: string) => Promise<string | null>) | null
}

/** What was said, and a field to say something. */
export function Comments({ comments, label, draft, onDraft, onSend }: CommentsProps) {
  const { t } = useTranslation()
  const { day } = useWriting()
  const errorText = useErrorText()
  const toast = useToast()
  const [isSending, setSending] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (onSend === null || text === '' || isSending) return
    setSending(true)
    const refusal = await onSend(text)
    setSending(false)
    setCode(refusal)
    if (refusal !== null) return
    onDraft('')
    toast.show({ kind: 'success', message: t('approvals.comments.sent') })
  }

  return (
    <>
      {comments.length > 0 && (
        <ul className={styles.list}>
          {comments.map(({ id, by, body, createdAt }) => (
            <li key={id}>
              <Avatar name={by.name} size="small" decorative />
              <div>
                <strong>{by.name}</strong> <small>{day(createdAt)}</small>
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {onSend && (
        <form className={styles.field} onSubmit={submit} noValidate>
          <TextArea
            label={label}
            rows={2}
            maxLength={2000}
            value={draft}
            error={code === null ? undefined : errorText(code)}
            onChange={(event) => onDraft(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            className={styles.send}
            loading={isSending}
            disabled={draft.trim() === ''}
          >
            {t('approvals.comments.send')}
          </Button>
        </form>
      )}
    </>
  )
}

/** How many comments an expense has, on its line. */
export function CommentCount({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <span className={lineStyles.comments}>
      <span aria-hidden="true">{count}</span>
      <VisuallyHidden>{t('approvals.comments.count', { count })}</VisuallyHidden>
      <Icon size={20}>
        <path d="M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5" />
      </Icon>
    </span>
  )
}
