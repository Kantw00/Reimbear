import { useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'

/** What the server says when a bank account waits for no decision any more. */
const DECIDED = ['ALREADY_DECIDED', 'NOT_FOUND']

/**
 * For the answer to a decision about a bank account: when somebody else decided first, it says so, and gives true. What
 * is on the page is then out of date, and whoever calls this asks for it again.
 */
export function useDecidedFirst(): (code: string) => boolean {
  const { t } = useTranslation()
  const toast = useToast()
  return (code) => {
    if (!DECIDED.includes(code)) return false
    toast.show({ kind: 'warning', message: t('accounting.payment.confirm.decidedFirst') })
    return true
  }
}
