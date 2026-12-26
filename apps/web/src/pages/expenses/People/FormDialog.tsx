import { type FormEvent, type ReactNode, useId } from 'react'
import { Alert, Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './People.module.css'

type FormDialogProps = {
  title: string
  description?: string
  action: string
  disabled?: boolean
  saving: boolean
  /** Why the server refused, when no field says it. */
  refusal?: string | undefined
  onClose: () => void
  onSubmit: () => void
  children?: ReactNode
}

/** A question with one action, which the Enter key also gives. */
export function FormDialog({ title, description, action, disabled, saving, refusal, ...rest }: FormDialogProps) {
  const { onClose, onSubmit, children } = rest
  const { t } = useTranslation()
  const form = useId()
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      {...(description && { description })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('notices.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={disabled} loading={saving}>
            {action}
          </Button>
        </>
      }
    >
      <form
        id={form}
        className={styles.form}
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        {children}
      </form>
    </Dialog>
  )
}

export function NoOtherManager() {
  const { t } = useTranslation()
  return <Alert kind="warning">{t('notices.people.noOtherManager')}</Alert>
}
