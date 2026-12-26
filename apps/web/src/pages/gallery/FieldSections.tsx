import { CodeField, FormField, PasswordField, Select, TextField } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './FieldSections.module.css'
import { Example, Section } from './Section.tsx'

// Sample values, as a person would type them.
const COMPANY = 'Alpenblick AG'
const HALF_AN_ADDRESS = 'mia@example'
const SHORT_PASSWORD = 'honeypot'

export function FieldSections() {
  const { t } = useTranslation()
  const roles = (
    <>
      <option value="employee">{t('gallery.sample.roleEmployee')}</option>
      <option value="manager">{t('gallery.sample.roleManager')}</option>
      <option value="accountant">{t('gallery.sample.roleAccountant')}</option>
      <option value="admin">{t('gallery.sample.roleAdmin')}</option>
    </>
  )
  return (
    <>
      <Section name="TextField">
        <Example label={t('gallery.state.default')} stretch>
          <TextField label={t('gallery.sample.companyName')} autoComplete="organization" />
        </Example>
        <Example label={t('gallery.state.withHint')} stretch>
          <TextField
            label={t('gallery.sample.email')}
            type="email"
            autoComplete="email"
            hint={t('gallery.sample.emailHint')}
          />
        </Example>
        <Example label={t('gallery.state.optional')} stretch>
          <TextField label={t('gallery.sample.costCentre')} optional />
        </Example>
        <Example label={t('gallery.state.filled')} stretch>
          <TextField label={t('gallery.sample.companyName')} defaultValue={COMPANY} />
        </Example>
        <Example label={t('gallery.state.error')} stretch>
          <TextField
            label={t('gallery.sample.email')}
            type="email"
            defaultValue={HALF_AN_ADDRESS}
            error={t('gallery.sample.emailError')}
          />
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <TextField label={t('gallery.sample.companyName')} defaultValue={COMPANY} disabled />
        </Example>
        <Example label={t('gallery.state.hiddenLabel')} stretch>
          <TextField
            label={t('gallery.sample.search')}
            type="search"
            placeholder={t('gallery.sample.search')}
            hideLabel
          />
        </Example>
      </Section>

      <Section name="PasswordField">
        <Example label={t('gallery.state.default')} stretch>
          <PasswordField label={t('gallery.sample.password')} />
        </Example>
        <Example label={t('gallery.state.withHint')} stretch>
          <PasswordField
            label={t('gallery.sample.newPassword')}
            autoComplete="new-password"
            hint={t('gallery.sample.passwordHint')}
          />
        </Example>
        <Example label={t('gallery.state.error')} stretch>
          <PasswordField
            label={t('gallery.sample.newPassword')}
            autoComplete="new-password"
            defaultValue={SHORT_PASSWORD}
            error={t('gallery.sample.passwordError')}
          />
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <PasswordField label={t('gallery.sample.password')} disabled />
        </Example>
      </Section>

      <Section name="CodeField">
        <Example label={t('gallery.state.withHint')} stretch>
          <CodeField label={t('gallery.sample.code')} hint={t('gallery.sample.codeHint')} />
        </Example>
        <Example label={t('gallery.state.filled')} stretch>
          <CodeField label={t('gallery.sample.code')} defaultValue="4821" />
        </Example>
        <Example label={t('gallery.state.error')} stretch>
          <CodeField label={t('gallery.sample.code')} defaultValue="482913" error={t('gallery.sample.codeError')} />
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <CodeField label={t('gallery.sample.code')} disabled />
        </Example>
      </Section>

      <Section name="Select">
        <Example label={t('gallery.state.default')} stretch>
          <Select label={t('gallery.sample.role')} defaultValue="employee">
            {roles}
          </Select>
        </Example>
        <Example label={t('gallery.state.withHint')} stretch>
          <Select label={t('gallery.sample.role')} defaultValue="manager" hint={t('gallery.sample.roleHint')}>
            {roles}
          </Select>
        </Example>
        <Example label={t('gallery.state.error')} stretch>
          <Select label={t('gallery.sample.role')} defaultValue="" error={t('gallery.sample.roleError')}>
            <option value="">{t('gallery.sample.roleNone')}</option>
            {roles}
          </Select>
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <Select label={t('gallery.sample.role')} defaultValue="admin" disabled>
            {roles}
          </Select>
        </Example>
      </Section>

      <Section name="FormField">
        <Example label={t('gallery.state.customControl')} stretch>
          <FormField label={t('gallery.sample.message')} hint={t('gallery.sample.messageHint')} optional>
            {(control) => <textarea {...control} className={styles.textarea} rows={3} />}
          </FormField>
        </Example>
      </Section>
    </>
  )
}
