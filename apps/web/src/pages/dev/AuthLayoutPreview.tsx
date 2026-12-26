import { type FormEvent, useState } from 'react'
import { useLocation } from 'react-router'
import { Alert, Button, Checkbox, PasswordField, TextField } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AuthLayout } from '../../layouts/index.ts'
import styles from './AuthLayoutPreview.module.css'

/**
 * AuthLayout as a page, with a sample sign-in form: the reference for its visual review. Sending the form shows the
 * success state; `?stamped` in the address shows it from the start. Development builds only.
 */
export function AuthLayoutPreview() {
  const { t } = useTranslation()
  const { search } = useLocation()
  const [signedIn, setSignedIn] = useState(() => new URLSearchParams(search).has('stamped'))

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSignedIn(true)
  }

  return (
    <AuthLayout title={t('gallery.sample.signIn')} intro={t('gallery.sample.signInIntro')} stamped={signedIn}>
      <title>{t('common.documentTitle', { page: 'AuthLayout' })}</title>
      <form className={styles.form} onSubmit={onSubmit}>
        {signedIn && <Alert kind="success">{t('gallery.sample.signedIn')}</Alert>}
        <TextField label={t('gallery.sample.email')} type="email" autoComplete="username" />
        <PasswordField label={t('gallery.sample.password')} />
        <Checkbox label={t('gallery.sample.remember')} />
        <Button type="submit" fullWidth>
          {t('gallery.sample.signIn')}
        </Button>
      </form>
    </AuthLayout>
  )
}
