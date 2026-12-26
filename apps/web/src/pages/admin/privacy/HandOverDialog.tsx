import { api } from '../../../api/client.ts'
import { PATHS } from '../../../app/paths.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Leaver } from '../types.ts'
import { nameAndAddress } from './nameAndAddress.ts'
import { savedFile } from './OwnData.tsx'
import { ProvenDialog } from './ProvenDialog.tsx'

type HandOverDialogProps = { leaver: Leaver; onDone: (message: string) => unknown; onClose: () => void }

/** Downloads the data of someone who has left and wrote to the company for them. */
export function HandOverDialog({ leaver, onDone, onClose }: HandOverDialogProps) {
  const { t } = useTranslation()
  const { userId } = leaver
  const name = nameAndAddress(leaver)
  return (
    <ProvenDialog
      title={t('admin.oldData.handOverDialog.title', { name })}
      description={t('admin.oldData.handOverDialog.text', { name: leaver.name })}
      action={t('admin.oldData.handOverDialog.action')}
      returnTo={PATHS.companySettings}
      send={(body) =>
        savedFile(
          api.POST('/api/privacy/leavers/{userId}/export', { params: { path: { userId } }, body, parseAs: 'stream' }),
        )
      }
      onDone={() => onDone(t('admin.oldData.handOverDialog.done', { name }))}
      onClose={onClose}
    />
  )
}
