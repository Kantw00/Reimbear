import { useTranslation } from '../../../i18n/index.ts'
import { RowAction } from '../actions.tsx'
import { useCopy } from '../useCopy.ts'
import sso from './sso.module.css'

/** The names and values that an administrator copies into another system. */
export function Values({ values }: { values: [name: string, value: string][] }) {
  const { t } = useTranslation()
  const copy = useCopy()
  return (
    <dl className={sso.values}>
      {values.map(([name, value]) => (
        <div key={name} className={sso.value}>
          <dt>{name}</dt>
          <dd>{value}</dd>
          <dd>
            <RowAction
              aria-label={t('admin.ssoSettings.copyName', { name })}
              onClick={() =>
                void copy(value, {
                  done: t('admin.ssoSettings.copied', { name }),
                  failed: t('admin.ssoSettings.notCopied'),
                })
              }
            >
              {t('admin.ssoSettings.copy')}
            </RowAction>
          </dd>
        </div>
      ))}
    </dl>
  )
}
