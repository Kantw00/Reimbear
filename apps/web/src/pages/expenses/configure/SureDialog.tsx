import { Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'

type SureDialogProps = {
  /** What will happen, for whom. */
  text: string
  onConfirm: () => void
  onClose: () => void
}

/** Asks once more before a setting is saved that is more likely a slip of the keyboard than a decision. */
export function SureDialog({ text, onConfirm, onClose }: SureDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.parts.sure.title')}
      description={text}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.sure.back')}
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {t('configure.parts.sure.save')}
          </Button>
        </>
      }
    />
  )
}
