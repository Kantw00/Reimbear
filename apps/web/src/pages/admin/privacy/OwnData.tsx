import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { saveAnswer } from '../../expenses/Exports/files.ts'
import { Setting } from '../AdminPage.tsx'
import { ActionButton } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Reply } from '../useAnswer.ts'

/** Saves the file of an answer, and gives the refusal as an answer of the API does. */
export async function savedFile(asked: Parameters<typeof saveAnswer>[0]): Promise<Reply<never>> {
  const code = await saveAnswer(asked)
  return code === null ? {} : { error: { code } }
}

/** What the person can take away: all that is known of them in this company. */
export function OwnData() {
  const { t } = useTranslation()
  const toast = useToast()
  const { current } = useCompany()
  if (current === null) return null
  return (
    <Setting title={t('admin.account.data.title')} text={t('admin.account.data.text', { company: current.name })}>
      <ActionButton
        variant="secondary"
        send={() => savedFile(api.POST('/api/privacy/export', { parseAs: 'stream' }))}
        onDone={() => toast.show({ kind: 'success', message: t('admin.account.data.done') })}
      >
        {t('admin.account.data.download')}
      </ActionButton>
      <p className={styles.small}>{t('admin.account.data.file')}</p>
      <p className={styles.small}>{t('admin.account.data.notIn')}</p>
    </Setting>
  )
}
