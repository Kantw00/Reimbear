import { can, type Permission, type Role } from '@reimbear/core'
import type { ReactNode } from 'react'
import { useCompany } from '../api/company.tsx'
import { useErrorText } from '../api/errors.ts'
import { EmptyState } from '../components/index.ts'
import { useTranslation } from '../i18n/index.ts'

/** Whether the roles give at least one of the permissions. A page that needs none is open to everyone. */
export function isOpenTo(roles: readonly Role[], needs: readonly Permission[]): boolean {
  return needs.length === 0 || needs.some((permission) => can(roles, permission))
}

/**
 * Shows a page to those whose roles open it. The others read that it is not theirs, or that they are in no company,
 * instead of an empty page.
 */
export function Allowed({ needs, children }: { needs: readonly Permission[]; children: ReactNode }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { current } = useCompany()
  if (isOpenTo(current?.roles ?? [], needs)) return children
  const title = t('expenses.parts.closed.title')
  return (
    <>
      <title>{t('common.documentTitle', { page: title })}</title>
      <EmptyState illustration={null} titleLevel={1} title={title}>
        {current === null ? t('admin.home.noCompany') : errorText('FORBIDDEN')}
      </EmptyState>
    </>
  )
}
