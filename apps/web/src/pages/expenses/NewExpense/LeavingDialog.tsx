import { Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'

type LeavingDialogProps = {
  open: boolean
  /** The last changes are still on their way: the page leaves by itself once they are saved, unless it is broken off. */
  isSlow: boolean
  /** What would be lost, in words. */
  losses: readonly string[]
  /** Nothing but the receipt is on its way: the page leaves by itself once it has arrived. */
  waits: boolean
  onStay: () => void
  onGo: () => void
}

/** Asks before a page is left on which something is not saved. */
export function LeavingDialog({ open, isSlow, losses, waits, onStay, onGo }: LeavingDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onClose={onStay}
      title={t(`expenses.form.leave.${isSlow ? 'slowTitle' : 'title'}`)}
      description={t(`expenses.form.leave.${isSlow ? 'slow' : 'text'}`)}
      actions={
        <>
          <Button variant="secondary" onClick={onStay}>
            {t('expenses.form.leave.stay')}
          </Button>
          <Button variant="danger" onClick={onGo}>
            {t(`expenses.form.leave.${isSlow ? 'goNow' : 'go'}`)}
          </Button>
        </>
      }
    >
      {!isSlow && (
        <ul>
          {losses.map((loss) => (
            <li key={loss}>{loss}</li>
          ))}
        </ul>
      )}
      {!isSlow && waits && <p>{t('expenses.form.leave.waits')}</p>}
    </Dialog>
  )
}
