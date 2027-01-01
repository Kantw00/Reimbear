import { type FormEvent, useId, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, TextField } from '../../../components/index.ts'
import { FAR_FROM_RATE } from '../../../expenses/Findings/Findings.tsx'
import { useFoundByPolicy } from '../../../expenses/policy/useFound.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { ToExplain } from './reportData.ts'
import { TextArea } from './TextArea.tsx'
import { useWords } from './words.ts'

type AnswerProps<Answer> = {
  onClose: () => void
  /** Gives the code of a refusal, or null when it is done and the dialog is no longer needed. */
  onAnswer: (answer: Answer) => Promise<string | null>
}

/** What a dialog that sends something holds: whether it is on its way, and why it was refused. */
function useAnswer<Answer>(onAnswer: AnswerProps<Answer>['onAnswer']) {
  const [isSending, setSending] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  async function send(answer: Answer) {
    if (isSending) return
    setSending(true)
    setCode(await onAnswer(answer))
    setSending(false)
  }
  return { isSending, code, setCode, send }
}

/** Asks for the reason why a report goes back to its owner. */
export function ReasonDialog({
  action,
  owner,
  onClose,
  onAnswer,
}: AnswerProps<string> & { action: 'refuse' | 'ask-correction'; owner: string }) {
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const form = useId()
  const [reason, setReason] = useState('')
  const { isSending, code, setCode, send } = useAnswer(onAnswer)

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (reason.trim() === '') setCode('REASON_REQUIRED')
    else void send(reason.trim())
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`reports.actions.${action}`)}
      description={t('reports.dialogs.decide.text', { name: owner })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('reports.actions.cancel')}
          </Button>
          <Button type="submit" form={form} variant={action === 'refuse' ? 'danger' : 'primary'} loading={isSending}>
            {t(`reports.actions.${action}`)}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={onSubmit}>
        <TextArea
          label={t('reports.dialogs.decide.reason')}
          maxLength={1000}
          value={reason}
          error={code === null ? undefined : errorText(code)}
          onChange={(event) => setReason(event.target.value)}
        />
      </form>
    </Dialog>
  )
}

/** Gives a draft another name. */
export function RenameDialog({ title, onClose, onAnswer }: AnswerProps<string> & { title: string }) {
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const form = useId()
  const [name, setName] = useState(title)
  const { isSending, code, send } = useAnswer(onAnswer)
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('reports.dialogs.name.title')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('reports.actions.cancel')}
          </Button>
          <Button type="submit" form={form} loading={isSending} disabled={name.trim() === ''}>
            {t('reports.dialogs.name.save')}
          </Button>
        </>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault()
          void send(name.trim())
        }}
      >
        <TextField
          label={t('reports.dialogs.name.field')}
          hint={t('reports.dialogs.name.hint')}
          maxLength={200}
          value={name}
          error={code === null ? undefined : errorText(code)}
          onChange={(event) => setName(event.target.value)}
        />
      </form>
    </Dialog>
  )
}

/** Makes sure that a draft may go. */
export function DeleteDialog({ onClose, onAnswer }: AnswerProps<null>) {
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const { isSending, code, send } = useAnswer(onAnswer)
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('reports.dialogs.delete.title')}
      description={t('reports.dialogs.delete.text')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('reports.actions.cancel')}
          </Button>
          <Button variant="danger" loading={isSending} onClick={() => void send(null)}>
            {t('reports.actions.delete')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}

/** An explanation as it is sent, by what it is about. */
export const explanationKey = ({ expense, kind }: ToExplain) => `${expense.id} ${kind}`

type ExplainDialogProps = {
  toExplain: readonly ToExplain[]
  /** What was written, by `explanationKey`. It is kept outside, so that a refusal loses nothing. */
  texts: ReadonlyMap<string, string>
  onWrite: (key: string, text: string) => void
  sendLabel: string
  isSending: boolean
  onClose: () => void
  onSend: () => void
}

/** Lets the person say why a rule warns, before whoever approves asks. They may also send without a word. */
export function ExplainDialog({
  toExplain,
  texts,
  onWrite,
  sendLabel,
  isSending,
  onClose,
  onSend,
}: ExplainDialogProps) {
  const { t } = useTranslation()
  const { nameOf, percent } = useWords()
  const foundByPolicy = useFoundByPolicy()
  /** With a policy, the figures: nobody has to open the expense again to know what is asked. */
  const hintOf = ({ expense, kind }: ToExplain) => {
    const figures = expense.findings.filter((finding) => finding.kind === kind).map(foundByPolicy)
    const said = figures.filter((each) => each !== null)
    return said.length > 0 ? said.join(' ') : t(`refusals.findings.${kind}`, { most: percent(FAR_FROM_RATE) })
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('reports.dialogs.explain.title')}
      description={t('reports.dialogs.explain.text')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('reports.actions.cancel')}
          </Button>
          <Button loading={isSending} onClick={onSend}>
            {sendLabel}
          </Button>
        </>
      }
    >
      {toExplain.map((each) => {
        const key = explanationKey(each)
        return (
          <TextArea
            key={key}
            label={t('reports.dialogs.explain.field', {
              name: nameOf(each.expense),
              flag: t(`reports.flags.${each.kind}`),
            })}
            hint={hintOf(each)}
            optional
            rows={2}
            maxLength={500}
            value={texts.get(key) ?? ''}
            onChange={(event) => onWrite(key, event.target.value)}
          />
        )
      })}
    </Dialog>
  )
}
