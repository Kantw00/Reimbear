import '../../i18n/gallery.ts'
import { useState } from 'react'
import { useLocation } from 'react-router'
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Pagination,
  Select,
  Table,
  TextField,
  useToast,
} from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AccountIcon, ActivityIcon, PeopleIcon, RulesIcon, SecurityIcon, SignOutIcon } from '../../icons/index.ts'
import { AppShell } from '../../layouts/index.ts'
import styles from './AppShellPreview.module.css'

const BASE = '/dev/layouts/app'

// Sample people. Names and addresses are what people typed, so they are not translated.
const MEMBERS = [
  { id: 'mia', name: 'Mia Keller', email: 'mia.keller@alpenblick.example', role: 'roleAdmin', active: true },
  { id: 'luc', name: 'Luc Morel', email: 'luc.morel@alpenblick.example', role: 'roleEmployee', active: true },
  { id: 'anna', name: 'Anna Rossi', email: 'anna.rossi@alpenblick.example', role: 'roleManager', active: true },
  { id: 'jonas', name: 'Jonas Weber', email: 'jonas.weber@alpenblick.example', role: 'roleAccountant', active: false },
] as const

/**
 * AppShell as a page, around a sample members screen: the reference for its visual review. The other pages of its
 * navigation are empty. Development builds only.
 */
export function AppShellPreview() {
  const { t } = useTranslation()
  const toast = useToast()
  const { pathname } = useLocation()
  const [page, setPage] = useState(1)
  const [inviting, setInviting] = useState(false)
  const nothing = () => {}

  function invite() {
    setInviting(false)
    toast.show({
      kind: 'success',
      title: t('gallery.sample.invitationSentTitle'),
      message: t('gallery.sample.invitationSent', { name: 'Elena Bianchi' }),
    })
  }

  return (
    <AppShell
      navigation={[
        { to: `${BASE}/members`, label: t('gallery.sample.members'), icon: <PeopleIcon /> },
        { to: `${BASE}/settings`, label: t('gallery.sample.companySettings'), icon: <RulesIcon /> },
        { to: `${BASE}/sso`, label: t('gallery.sample.ssoTitle'), icon: <SecurityIcon /> },
        { to: `${BASE}/activity`, label: t('gallery.sample.activityLog'), icon: <ActivityIcon /> },
      ]}
      companySwitcher={
        <Select label={t('gallery.sample.company')} hideLabel defaultValue="alpenblick" className={styles.company}>
          <option value="alpenblick">Alpenblick AG</option>
          <option value="lumiere">Lumière SA</option>
        </Select>
      }
      account={{
        name: 'Mia Keller',
        items: [
          { id: 'profile', label: t('gallery.sample.profile'), icon: <AccountIcon />, onSelect: nothing },
          { id: 'sign-out', label: t('gallery.sample.signOut'), icon: <SignOutIcon />, onSelect: nothing },
        ],
      }}
    >
      <title>{t('common.documentTitle', { page: 'AppShell' })}</title>
      {pathname === `${BASE}/members` ? (
        <div className={styles.page}>
          <div className={styles.heading}>
            <div className={styles.titles}>
              <h1>{t('gallery.sample.members')}</h1>
              <p>{t('gallery.sample.membersIntro')}</p>
            </div>
            <Button onClick={() => setInviting(true)}>{t('gallery.sample.inviteMember')}</Button>
          </div>
          <Table
            caption={t('gallery.sample.members')}
            hideCaption
            rows={[...MEMBERS]}
            rowKey={(member) => member.id}
            columns={[
              { id: 'name', header: t('gallery.sample.name'), cell: (member) => member.name },
              { id: 'email', header: t('gallery.sample.email'), cell: (member) => member.email },
              { id: 'role', header: t('gallery.sample.role'), cell: (member) => t(`gallery.sample.${member.role}`) },
              {
                id: 'status',
                header: t('gallery.sample.status'),
                cell: (member) =>
                  member.active ? (
                    <Badge tone="success">{t('gallery.sample.statusActive')}</Badge>
                  ) : (
                    <Badge tone="warning">{t('gallery.sample.statusInvited')}</Badge>
                  ),
              },
            ]}
          />
          <Pagination page={page} pageCount={3} onPageChange={setPage} />
          <Dialog
            open={inviting}
            onClose={() => setInviting(false)}
            title={t('gallery.sample.inviteMember')}
            description={t('gallery.sample.inviteText')}
            actions={
              <>
                <Button variant="secondary" onClick={() => setInviting(false)}>
                  {t('gallery.sample.cancel')}
                </Button>
                <Button onClick={invite}>{t('gallery.sample.sendInvitation')}</Button>
              </>
            }
          >
            <TextField label={t('gallery.sample.email')} type="email" autoComplete="off" />
          </Dialog>
        </div>
      ) : (
        <EmptyState titleLevel={1} title={t('gallery.sample.nothingYetTitle')}>
          {t('gallery.sample.nothingYetText')}
        </EmptyState>
      )}
    </AppShell>
  )
}
