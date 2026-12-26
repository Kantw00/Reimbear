import { type Adjustment, companyTheme, reimbearTheme } from '@reimbear/theme'
import { type FormEvent, useMemo, useState } from 'react'
import { api, inCompany } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Switch, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { LogoOf } from '../../../theme/Logo.tsx'
import type { AssetKind } from '../../../theme/publishedLook.ts'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import { themeVariables } from '../../../theme/themeVariables.ts'
import { ColourField } from './ColourField.tsx'
import { ImageField } from './ImageField.tsx'
import styles from './Look.module.css'
import { type FullLook, formOf, isOwn, type LookForm, lookOf, readForm, type TextName } from './lookForm.ts'
import { Preview } from './Preview.tsx'
import { ResetDialog } from './ResetDialog.tsx'
import { TextArea } from './TextArea.tsx'
import { usePictures } from './usePictures.ts'

type LookEditorProps = {
  company: { id: string; name: string }
  /** The look as the server has it. */
  saved: FullLook
  onPublished: (look: FullLook) => void
  onReset: () => void
}

/** The form of the look, beside what it gives. Everyone sees it once it is published, and nothing of it before. */
export function LookEditor({ company, saved, onPublished, onReset }: LookEditorProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('image')
  const toast = useToast()
  const { refreshLook } = useTheme()
  const [form, setForm] = useState(() => formOf(saved))
  const { places, assets, isSending, send, remove } = usePictures(company.id, saved.assets)
  const [wrong, setWrong] = useState<TextName | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [resetting, setResetting] = useState(false)

  const { primary, accent } = form
  // The colours alone: the preview shows a name that is still being typed, whatever it is.
  const { theme, adjusted } = useMemo(
    () =>
      companyTheme({
        ...lookOf({ primary, accent, name: '', welcome: '', footer: null, showBear: true }),
      }),
    [primary, accent],
  )
  const name = form.name.trim() || reimbearTheme.name
  const [light, dark] = [places['logo-light'].picture?.address, places['logo-dark'].picture?.address]
  const logo = { light: light ?? dark ?? null, dark: dark ?? light ?? null }
  const greeting = t('configure.look.welcomeTo', { name })

  function change(part: Partial<LookForm>) {
    setForm((now) => ({ ...now, ...part }))
    if (wrong !== null && wrong in part) setWrong(null)
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = event.currentTarget.elements
    const look = readForm(form)
    setRefusal(null)
    setWrong(typeof look === 'string' ? look : null)
    if (typeof look === 'string') {
      const field = fields.namedItem(look)
      if (field instanceof HTMLElement) field.focus()
      return
    }
    setPublishing(true)
    // The person can go to another company before the draft is saved. What is published is still this one.
    const headers = inCompany(company.id)
    const draft = await api.PUT('/api/look/draft', { headers, body: { ...look, assets } })
    const { error } = draft.error ? draft : await api.POST('/api/look/publish', { headers })
    setPublishing(false)
    if (error || !draft.data) {
      setRefusal(codeOf(error))
      return
    }
    onPublished(draft.data.draft)
    toast.show({
      kind: 'success',
      title: t('configure.look.publishedTitle'),
      message: t('configure.look.publishedText', { name: look.name ?? company.name }),
    })
    void refreshLook()
  }

  const colour = (key: 'main' | 'accent', field: 'primary' | 'accent', token: Adjustment['token']) => (
    <ColourField
      label={t(`configure.look.${key}.label`)}
      about={t(`configure.look.${key}.about`, { colour: form[field].toUpperCase() })}
      value={form[field]}
      adjusted={adjusted.filter((one) => one.token === token)}
      onChange={(value) => change({ [field]: value })}
    />
  )
  const place = (kind: AssetKind) => ({
    place: places[kind],
    onChoose: (file: File) => void send(kind, file),
    onRemove: () => remove(kind),
  })

  return (
    <div className={styles.columns}>
      <form className={styles.form} noValidate onSubmit={(event) => void publish(event)}>
        <TextField
          name="name"
          label={t('configure.look.name')}
          value={form.name}
          error={wrong === 'name' ? t('configure.look.nameRefused') : undefined}
          onChange={(event) => change({ name: event.target.value })}
        />
        <div className={styles.field}>
          <div>
            <div className={styles.label} aria-hidden="true">
              {t('configure.look.logo')}
            </div>
            <p className={styles.hint}>{t('configure.look.formats')}</p>
          </div>
          <div className={styles.logos}>
            {(['light', 'dark'] as const).map((mode) => (
              <ImageField
                key={mode}
                {...place(`logo-${mode}`)}
                title={t(`configure.look.logoFor.${mode}`)}
                hideTitle
                ground={themeVariables(mode, theme.colors[mode])}
                empty={<LogoOf name={name} address={logo[mode]} mode={mode} className={styles.logo} />}
                add={t(`configure.look.addLogo.${mode}`)}
                replace={t(`configure.look.replaceLogo.${mode}`)}
              />
            ))}
          </div>
        </div>
        {colour('main', 'primary', 'primary')}
        {colour('accent', 'accent', 'link')}
        <Switch
          label={t('configure.look.bear')}
          hint={t('configure.look.bearHint')}
          checked={form.showBear}
          onChange={(event) => change({ showBear: event.target.checked })}
        />
        <TextArea
          name="welcome"
          optional
          label={t('configure.look.welcomeText')}
          hint={
            // Under its own name, Reimbear says nothing there.
            name === reimbearTheme.name
              ? t('configure.look.welcomeTextPlace')
              : t('configure.look.welcomeTextHint', { greeting })
          }
          value={form.welcome}
          error={wrong === 'welcome' ? t('configure.look.textRefused') : undefined}
          onChange={(event) => change({ welcome: event.target.value })}
        />
        <ImageField
          {...place('welcome')}
          title={t('configure.look.welcomeImage')}
          hint={t('configure.look.welcomeImageHint')}
          add={t('configure.look.add')}
          replace={t('configure.look.replace')}
        />
        <ImageField
          {...place('icon')}
          title={t('configure.look.icon')}
          hint={t('configure.look.iconHint')}
          add={t('configure.look.add')}
          replace={t('configure.look.replace')}
        />
        {refusal !== null && <Alert kind="danger">{errorText(refusal)}</Alert>}
        <div className={styles.publish}>
          <Button type="submit" loading={publishing} disabled={isSending}>
            {t('configure.look.publish')}
          </Button>
          {isOwn(saved) && (
            <Button variant="quiet" onClick={() => setResetting(true)}>
              {t('configure.look.reset')}
            </Button>
          )}
        </div>
      </form>
      <Preview
        theme={{ ...theme, name }}
        logo={logo}
        welcomeImage={places.welcome.picture?.address ?? null}
        greeting={form.welcome.trim() === '' ? greeting : form.welcome}
      />
      {resetting && (
        <ResetDialog
          company={company.id}
          name={saved.name ?? company.name}
          onClose={() => setResetting(false)}
          onReset={() => {
            onReset()
            toast.show({ kind: 'success', message: t('configure.look.resetDone') })
            void refreshLook()
          }}
        />
      )}
    </div>
  )
}
