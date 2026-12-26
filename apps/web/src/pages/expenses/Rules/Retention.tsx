import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useAddressed } from '../../../app/useAddressed.ts'
import { Button, Dialog, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { TextButton } from '../configure/TextButton.tsx'
import styles from './Rules.module.css'

type RetentionProps = {
  years: number
  /** The least that a company of this country can choose. */
  minimum: number
  isAdmin: boolean
  /** Reads the settings again. */
  onChanged: () => Promise<void>
}

/** How long the receipts stay, which the law of the country gives a lower end. */
export function Retention({ years, minimum, isAdmin, onChanged }: RetentionProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const titleRef = useAddressed<HTMLHeadingElement>('retention')
  const title = t('configure.rules.retention.title')
  return (
    <Section id="retention" title={title} titleRef={titleRef}>
      <div className={styles.kept}>
        <div className={listStyles.words}>
          <p>{t('configure.rules.retention.text', { years })}</p>
          <p>{t('configure.rules.retention.minimum', { minimum })}</p>
        </div>
        {isAdmin && (
          <TextButton aria-label={t('configure.parts.changeOf', { name: title })} onClick={() => setOpen(true)}>
            {t('configure.parts.change')}
          </TextButton>
        )}
      </div>
      {isOpen && (
        <RetentionDialog years={years} minimum={minimum} onClose={() => setOpen(false)} onChanged={onChanged} />
      )}
    </Section>
  )
}

type RetentionDialogProps = Omit<RetentionProps, 'isAdmin'> & { onClose: () => void }

function RetentionDialog({ years, minimum, onClose, onChanged }: RetentionDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const formId = useId()
  const [text, setText] = useState(String(years))
  const [error, setError] = useState<string>()
  const [isSaving, setSaving] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    const retentionYears = /^\d{1,2}$/.test(text.trim()) ? Number(text) : 0
    if (retentionYears < minimum || retentionYears > 30) {
      return setError(t('configure.rules.retention.wrong', { minimum }))
    }
    setError(undefined)
    setSaving(true)
    const { error: refusal } = await api.PATCH('/api/accounting-settings', { body: { retentionYears } })
    if (refusal) {
      setSaving(false)
      return setError(errorText(codeOf(refusal)))
    }
    await onChanged()
    onClose()
    const saved = retentionYears < years ? 'savedShorter' : 'saved'
    toast.show({ kind: 'success', message: t(`configure.rules.retention.${saved}`, { years: retentionYears }) })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.rules.retention.title')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('configure.parts.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} onSubmit={(event) => void save(event)} noValidate>
        <TextField
          label={t('configure.rules.retention.years')}
          hint={t('configure.rules.retention.hint', { minimum })}
          inputMode="numeric"
          value={text}
          error={error}
          onChange={(event) => setText(event.target.value)}
        />
      </form>
    </Dialog>
  )
}
