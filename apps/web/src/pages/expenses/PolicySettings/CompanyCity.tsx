import { type FormEvent, useId, useState } from 'react'
import { Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import listStyles from '../configure/configure.module.css'
import { type City, CityField } from './CityField.tsx'
import { useEditing } from './editing.ts'
import styles from './Rule.module.css'

/** The city of the company, in the sentence that measures from it. */
export function CompanyCity() {
  const { t } = useTranslation()
  const { draft, saved, isNew, isReadOnly, homeName, change } = useEditing()
  const [isOpen, setOpen] = useState(false)
  const before = homeName ?? saved.city?.city ?? null
  const isSaved = draft.city !== null && draft.city.cityId === saved.city?.cityId
  const name = isSaved ? before : (draft.city?.city ?? null)
  if (isReadOnly) return <strong>{name ?? t('policySettings.city.yours')}</strong>
  return (
    <>
      {!isNew && before !== null && before !== name && <del className={styles.before}>{before}</del>}{' '}
      <button
        type="button"
        className={styles.ask}
        aria-label={`${t('policySettings.city.choose')}: ${name ?? t('policySettings.city.yours')}`}
        onClick={() => setOpen(true)}
      >
        {name ?? t('policySettings.city.yours')}
      </button>
      {isOpen && (
        <CityDialog
          onClose={() => setOpen(false)}
          onSave={(city) => {
            change({ city })
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

type CityDialogProps = {
  onClose: () => void
  onSave: (city: { country: string; city: string; cityId: number | null }) => void
}

function CityDialog({ onClose, onSave }: CityDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const [city, setCity] = useState<City>({ text: '', chosen: null })
  const [isAsked, setAsked] = useState(false)
  const { chosen } = city

  function save(event: FormEvent) {
    event.preventDefault()
    // So as not to close the dialogs around, or save the sheet.
    event.stopPropagation()
    setAsked(true)
    if (chosen?.city) onSave({ country: chosen.country, city: chosen.city, cityId: chosen.cityId })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('policySettings.city.title')}
      description={t('policySettings.city.text')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId}>
            {t('policySettings.city.take')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} noValidate onSubmit={save}>
        <CityField
          label={t('policySettings.city.label')}
          city={city}
          error={isAsked && chosen === null ? t('policySettings.city.missing') : undefined}
          onChange={setCity}
        />
      </form>
    </Dialog>
  )
}
