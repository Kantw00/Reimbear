import { useState } from 'react'
import { Button, Dialog, Menu, Select, TextField, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AccountIcon, SecurityIcon, SignOutIcon } from '../../icons/index.ts'
import { Example, Section } from './Section.tsx'

// The people of the sample texts.
const MEMBER = 'Luc Morel'
const SIGNED_IN = 'Mia Keller'

export function OverlaySections() {
  const { t } = useTranslation()
  const toast = useToast()
  const [dialog, setDialog] = useState<'question' | 'form'>()
  const close = () => setDialog(undefined)
  const nothing = () => {}
  return (
    <>
      <Section name="Dialog">
        <Example label={t('gallery.state.question')}>
          <Button variant="danger" onClick={() => setDialog('question')}>
            {t('gallery.sample.removeMember')}
          </Button>
        </Example>
        <Example label={t('gallery.state.shortForm')}>
          <Button variant="secondary" onClick={() => setDialog('form')}>
            {t('gallery.sample.inviteMember')}
          </Button>
        </Example>
        <Dialog
          open={dialog === 'question'}
          onClose={close}
          title={t('gallery.sample.removeTitle', { name: MEMBER })}
          description={t('gallery.sample.removeText', { name: MEMBER })}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('gallery.sample.cancel')}
              </Button>
              <Button variant="danger" onClick={close}>
                {t('gallery.sample.removeMember')}
              </Button>
            </>
          }
        />
        <Dialog
          open={dialog === 'form'}
          onClose={close}
          title={t('gallery.sample.inviteMember')}
          description={t('gallery.sample.inviteText')}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('gallery.sample.cancel')}
              </Button>
              <Button onClick={close}>{t('gallery.sample.sendInvitation')}</Button>
            </>
          }
        >
          <TextField label={t('gallery.sample.email')} type="email" autoComplete="off" />
          <Select label={t('gallery.sample.role')} defaultValue="employee">
            <option value="employee">{t('gallery.sample.roleEmployee')}</option>
            <option value="manager">{t('gallery.sample.roleManager')}</option>
            <option value="accountant">{t('gallery.sample.roleAccountant')}</option>
            <option value="admin">{t('gallery.sample.roleAdmin')}</option>
          </Select>
        </Dialog>
      </Section>

      <Section name="Menu">
        <Example label={t('gallery.state.default')}>
          <Menu
            button={t('gallery.sample.actions')}
            items={[
              { id: 'role', label: t('gallery.sample.changeRole'), onSelect: nothing },
              { id: 'again', label: t('gallery.sample.sendAgain'), onSelect: nothing },
              { id: 'remove', label: t('gallery.sample.removeMember'), onSelect: nothing },
            ]}
          />
        </Example>
        <Example label={t('gallery.state.withIcon')}>
          <Menu
            button={SIGNED_IN}
            label={t('shell.account', { name: SIGNED_IN })}
            items={[
              { id: 'profile', label: t('gallery.sample.profile'), icon: <AccountIcon />, onSelect: nothing },
              { id: 'security', label: t('gallery.sample.tabSecurity'), icon: <SecurityIcon />, onSelect: nothing },
              { id: 'sign-out', label: t('gallery.sample.signOut'), icon: <SignOutIcon />, onSelect: nothing },
            ]}
          />
        </Example>
      </Section>

      <Section name="Toast">
        <Example label={t('alert.info')}>
          <Button variant="secondary" onClick={() => toast.show({ message: t('gallery.sample.ssoInfo') })}>
            {t('gallery.sample.showMessage')}
          </Button>
        </Example>
        <Example label={t('alert.success')}>
          <Button
            variant="secondary"
            onClick={() =>
              toast.show({
                kind: 'success',
                title: t('gallery.sample.invitationSentTitle'),
                message: t('gallery.sample.invitationSent', { name: MEMBER }),
              })
            }
          >
            {t('gallery.sample.showMessage')}
          </Button>
        </Example>
        <Example label={t('alert.warning')}>
          <Button
            variant="secondary"
            onClick={() =>
              toast.show({ kind: 'warning', message: t('gallery.sample.invitationExpires', { name: MEMBER }) })
            }
          >
            {t('gallery.sample.showMessage')}
          </Button>
        </Example>
        <Example label={t('alert.danger')}>
          <Button
            variant="secondary"
            onClick={() =>
              toast.show({
                kind: 'danger',
                title: t('gallery.sample.invitationFailedTitle'),
                message: t('gallery.sample.invitationFailed'),
              })
            }
          >
            {t('gallery.sample.showMessage')}
          </Button>
        </Example>
      </Section>
    </>
  )
}
