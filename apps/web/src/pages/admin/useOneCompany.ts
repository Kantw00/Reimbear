import { currentCompanyId } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'

/** In place of a refusal: the person went to another company, and has been told. */
export const LEFT = { code: 'LEFT' }

/**
 * For a change that takes several requests, one after the other. Each request is for the company that is chosen when it
 * leaves, so the later ones could reach another company than the first. Call what this gives when the change starts, and
 * the function that it returns before each request: `false` means to stop there.
 */
export function useOneCompany(): () => () => boolean {
  const { t } = useTranslation()
  const toast = useToast()
  const { current } = useCompany()
  return () => {
    const started = currentCompanyId()
    return () => {
      if (currentCompanyId() === started) return true
      toast.show({ kind: 'warning', ...(current && { title: current.name }), message: t('admin.leftCompany') })
      return false
    }
  }
}
