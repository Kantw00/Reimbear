import type { Role } from '@reimbear/core'
import { Alert, Checkbox } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from '../admin.module.css'
import { ROLES } from '../roles.ts'

type RoleChoiceProps = {
  value: Role[]
  onChange: (roles: Role[]) => void
  /** Says that no role was chosen. */
  missing: boolean
}

/** The four roles, each with what it adds. At least one is needed. */
export function RoleChoice({ value, onChange, missing }: RoleChoiceProps) {
  const { t } = useTranslation()
  return (
    <fieldset className={styles.roles}>
      <legend>{t('admin.members.roles')}</legend>
      <p className={styles.small}>{t('admin.members.rolesHint')}</p>
      {ROLES.map((role) => (
        <Checkbox
          key={role}
          label={t(`admin.roles.${role}`)}
          hint={t(`admin.members.roleHints.${role}`)}
          checked={value.includes(role)}
          onChange={({ target }) =>
            onChange(ROLES.filter((other) => (other === role ? target.checked : value.includes(other))))
          }
        />
      ))}
      {missing && value.length === 0 && <Alert kind="danger">{t('admin.members.rolesMissing')}</Alert>}
    </fieldset>
  )
}
