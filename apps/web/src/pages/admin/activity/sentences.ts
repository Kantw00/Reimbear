import { isLanguage, LANGUAGES, useTranslation } from '../../../i18n/index.ts'
import admin from '../../../i18n/locales/en/admin.json' with { type: 'json' }
import { useRoleNames } from '../roles.ts'
import type { AuditEvent } from '../types.ts'

type Data = Record<string, unknown>

/**
 * The key of the sentence for an action, or null for one that a later server records and this app does not know. An
 * action such as `member.removed` is the path of its sentence in the catalogue.
 */
export function sentenceKeyOf(action: string, data: Data): string | null {
  // The only action that says two things.
  const path = action === 'sso.required-changed' ? `${action}.${data.ssoRequired ? 'on' : 'off'}` : action
  let found: unknown = admin.activity.actions
  for (const part of path.split('.')) {
    if (typeof found !== 'object' || found === null || !Object.hasOwn(found, part)) return null
    found = (found as Data)[part]
  }
  return typeof found === 'string' ? `admin.activity.actions.${path}` : null
}

/** Gives the functions that say what an event is, and about whom or what. */
export function useSentences() {
  const { t } = useTranslation()
  const roleNames = useRoleNames()

  function whatOf(data: Data): string {
    if (Array.isArray(data.roles)) return roleNames(data.roles)
    if (typeof data.emergencyAccess === 'boolean') {
      return t(data.emergencyAccess ? 'admin.activity.given' : 'admin.activity.taken')
    }
    if (typeof data.previousName === 'string' && typeof data.name === 'string') {
      return t('admin.activity.renamed', { before: data.previousName, after: data.name })
    }
    if (isLanguage(data.locale)) return t('admin.activity.language', { name: LANGUAGES[data.locale] })
    return ''
  }

  return {
    actionOf({ action, data }: AuditEvent): string {
      const key = sentenceKeyOf(action, data)
      return key === null ? action : t(key as 'admin.activity.actions.company.created')
    },
    /** As in "Eve Employee: Manager", or one of the two, or nothing. */
    detailsOf({ targetName, targetEmail, data }: AuditEvent): string {
      const what = whatOf(data)
      const who = targetEmail === null ? targetName : `${targetName} (${targetEmail})`
      if (who === null || what === '') return who ?? what
      return t('admin.activity.about', { who, what })
    },
  }
}
