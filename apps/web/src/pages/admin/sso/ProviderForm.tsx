import { type ChangeEvent, type FormEvent, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import {
  Alert,
  Button,
  Checkbox,
  FormField,
  PasswordField,
  Select,
  TextField,
  useToast,
} from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from '../admin.module.css'
import type { Provider } from '../types.ts'
import { LEFT, useOneCompany } from '../useOneCompany.ts'
import { CurrentCertificates } from './certificates.tsx'
import { certificatesIn, changesOf, type Draft, draftOf, fieldOf, type Kind, missingIn, newProvider } from './draft.ts'
import sso from './sso.module.css'

/** The server takes no more for one provider. */
const MAX_CERTIFICATES = 3

type ProviderFormProps = {
  kind: Kind
  /** The provider to change. Without one, the form adds a provider. */
  provider?: Provider
  /** Called with the name of the provider once it is saved. */
  onDone: (name: string) => unknown
  onCancel: () => unknown
  /** Asks for the provider again, when its certificates changed while the form stays open. */
  reload?: () => Promise<void>
}

/** The settings of an identity provider. Its certificates and its client secret are only ever written. */
export function ProviderForm({ kind, provider, onDone, onCancel, reload }: ProviderFormProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const oneCompany = useOneCompany()
  const [draft, setDraft] = useState(() => draftOf(provider))
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({})
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const clearsTest = provider !== undefined && changesOf(provider, draft).clearsTest

  const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }))
  const field = (name: Exclude<keyof Draft, 'autoProvision'>) => ({
    value: draft[name],
    onChange: ({ target }: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      set({ [name]: target.value }),
  })
  /** A field whose value is copied from another system, letter by letter. */
  const copied = (name: Exclude<keyof Draft, 'autoProvision'>) => ({
    ...field(name),
    error: errors[name],
    autoComplete: 'off',
    autoCapitalize: 'none',
    spellCheck: false,
  })

  /** Saves the provider, and gives the refusal if there is one. */
  async function save(): Promise<unknown> {
    if (provider === undefined) {
      return (await api.POST('/api/sso/providers', { body: newProvider(kind, draft) })).error
    }
    const params = { path: { id: provider.id } }
    const isStillThere = oneCompany()
    // The certificates come first: they are refused most often, and then nothing else has changed.
    const waiting = draft.certificates.trim() === '' ? [] : certificatesIn(draft.certificates)
    while (waiting[0] !== undefined) {
      if (!isStillThere()) return LEFT
      const body = { certificate: waiting[0] }
      const { error } = await api.POST('/api/sso/providers/{id}/certificates', { params, body })
      if (error) return error
      waiting.shift()
      // What is saved leaves the field, so that a second try does not send it again.
      set({ certificates: waiting.join('\n') })
      await reload?.()
    }
    const { changes } = changesOf(provider, draft)
    if (Object.keys(changes).length === 0) return undefined
    if (!isStillThere()) return LEFT
    return (await api.PATCH('/api/sso/providers/{id}', { params, body: changes })).error
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setCode(null)
    const missing = missingIn(kind, draft, provider === undefined)
    setErrors(Object.fromEntries(missing.map((name) => [name, t('admin.fillIn')])))
    if (missing.length > 0) return
    if (certificatesIn(draft.certificates).length > MAX_CERTIFICATES) {
      return setErrors({ certificates: errorText('TOO_MANY_CERTIFICATES') })
    }
    setBusy(true)
    const refusal = await save()
    setBusy(false)
    if (refusal === undefined) return void onDone(draft.name.trim())
    if (refusal === LEFT) return
    const refused = codeOf(refusal)
    const name = fieldOf(kind, refused)
    if (name === null) setCode(refused)
    else setErrors({ [name]: errorText(refused) })
  }

  const saml = () => (
    <>
      <TextField label={t('admin.ssoSettings.form.idpEntityId')} {...copied('idpEntityId')} />
      <TextField label={t('admin.ssoSettings.form.ssoUrl')} type="url" {...copied('ssoUrl')} />
      {provider?.saml && (
        <CurrentCertificates
          provider={provider}
          certificates={provider.saml.certificates}
          onRemoved={() => {
            toast.show({ kind: 'success', message: t('admin.ssoSettings.certificateDialog.done') })
            void reload?.()
          }}
        />
      )}
      <FormField
        label={t(provider ? 'admin.ssoSettings.certificates.add' : 'admin.ssoSettings.form.certificates')}
        hint={t(provider ? 'admin.ssoSettings.certificates.addHint' : 'admin.ssoSettings.form.certificatesHint')}
        optional={provider !== undefined}
        error={errors.certificates}
      >
        {(control) => <textarea {...control} {...field('certificates')} className={sso.textarea} spellCheck={false} />}
      </FormField>
      <Select
        label={t('admin.ssoSettings.form.requireSigned')}
        hint={t('admin.ssoSettings.form.requireSignedHint')}
        {...field('requireSigned')}
      >
        {(['assertion', 'response', 'both'] as const).map((part) => (
          <option key={part} value={part}>
            {t(`admin.ssoSettings.form.${part}`)}
          </option>
        ))}
      </Select>
      <TextField
        label={t('admin.ssoSettings.form.emailAttribute')}
        hint={t('admin.ssoSettings.form.emailAttributeHint')}
        optional
        {...copied('emailAttribute')}
      />
      <TextField label={t('admin.ssoSettings.form.nameAttribute')} optional {...copied('nameAttribute')} />
    </>
  )

  const oidc = () => (
    <>
      <TextField
        label={t('admin.ssoSettings.form.issuer')}
        hint={t('admin.ssoSettings.form.issuerHint')}
        type="url"
        {...copied('issuer')}
      />
      <TextField label={t('admin.ssoSettings.form.clientId')} {...copied('clientId')} />
      <PasswordField
        label={t('admin.ssoSettings.form.clientSecret')}
        hint={provider && t('admin.ssoSettings.form.clientSecretHint')}
        autoComplete="new-password"
        {...field('clientSecret')}
        error={errors.clientSecret}
      />
      <TextField
        label={t('admin.ssoSettings.form.emailClaim')}
        hint={t('admin.ssoSettings.form.emailClaimHint')}
        optional
        {...copied('emailClaim')}
      />
    </>
  )

  return (
    <form noValidate className={`${styles.form} ${sso.form}`} onSubmit={(event) => void submit(event)}>
      <TextField
        label={t('admin.ssoSettings.form.name')}
        hint={t('admin.ssoSettings.form.nameHint')}
        autoComplete="off"
        {...field('name')}
        error={errors.name}
      />
      {kind === 'saml' ? saml() : oidc()}
      <Checkbox
        label={t('admin.ssoSettings.form.autoProvision')}
        hint={t('admin.ssoSettings.form.autoProvisionHint')}
        checked={draft.autoProvision}
        onChange={(event) => set({ autoProvision: event.target.checked })}
      />
      {provider && clearsTest && (
        <Alert kind="warning">{t('admin.ssoSettings.form.clearsTest', { name: provider.name })}</Alert>
      )}
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      <div className={styles.buttons}>
        <Button type="submit" loading={busy}>
          {t(provider ? 'admin.ssoSettings.form.save' : 'admin.ssoSettings.form.add')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('admin.cancel')}
        </Button>
      </div>
    </form>
  )
}
