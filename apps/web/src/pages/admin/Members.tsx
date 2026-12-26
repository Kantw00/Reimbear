import { useId, useState } from 'react'
import { api } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { useSession } from '../../api/session.tsx'
import { Button, EmptyState, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AdminPage, Loaded, Restricted } from './AdminPage.tsx'
import styles from './admin.module.css'
import { InviteDialog } from './members/InviteDialog.tsx'
import { EmergencyDialog, RemoveDialog, RolesDialog } from './members/MemberDialogs.tsx'
import { InvitationTable, type MemberAction, MemberTable } from './members/tables.tsx'
import { loadTeams, type Teams } from './teams.ts'
import type { Invitation, Member } from './types.ts'
import { type Reply, useAnswer } from './useAnswer.ts'

type Everyone = { members: Member[]; invitations: Invitation[]; teams: Teams }

async function loadEveryone(): Promise<Reply<Everyone>> {
  const [members, invitations, teams] = await Promise.all([
    api.GET('/api/members'),
    api.GET('/api/invitations'),
    loadTeams(),
  ])
  if (!members.data || !invitations.data || !teams.data) {
    return { error: members.error ?? invitations.error ?? teams.error }
  }
  return { data: { members: members.data.members, invitations: invitations.data.invitations, teams: teams.data } }
}

const DIALOGS = { emergency: EmergencyDialog, roles: RolesDialog, remove: RemoveDialog }

/** The people of the company, their roles and the invitations. */
export function Members() {
  const { t } = useTranslation()
  return (
    <Restricted needs="member.manage" title={t('admin.members.title')}>
      {({ name }) => <People company={name} />}
    </Restricted>
  )
}

function People({ company }: { company: string }) {
  const { t } = useTranslation()
  const toast = useToast()
  const { user } = useSession()
  const { review } = useCompany()
  const answer = useAnswer(loadEveryone)
  const [open, setOpen] = useState<{ action: MemberAction; member: Member } | 'invite' | null>(null)
  const pending = useId()
  const close = () => setOpen(null)

  async function done(message: string, member?: Member) {
    close()
    toast.show({ kind: 'success', message })
    // Whoever changed what they are themselves may have lost the right to be here: the frame has to know first.
    if (member && member.userId === user?.id) await review()
    await answer.reload()
  }

  const invite = <Button onClick={() => setOpen('invite')}>{t('admin.members.invite')}</Button>

  function dialog(teams: Teams) {
    if (open === null) return null
    if (open === 'invite') {
      return (
        <InviteDialog
          company={company}
          teams={teams.teams}
          onDone={(email) => done(t('admin.members.inviteDialog.done', { email }))}
          onClose={close}
        />
      )
    }
    const { action, member } = open
    const Dialog = DIALOGS[action]
    return (
      <Dialog
        member={member}
        company={company}
        onStale={answer.reload}
        onDone={(message) => done(message, member)}
        onClose={close}
      />
    )
  }

  return (
    <AdminPage
      title={t('admin.members.title')}
      intro={t('admin.members.intro', { company })}
      action={answer.data && invite}
    >
      <Loaded answer={answer}>
        {({ members, invitations, teams }) => (
          <>
            <MemberTable members={members} teams={teams} onAction={(action, member) => setOpen({ action, member })} />
            {members.length === 1 && invitations.length === 0 ? (
              <EmptyState title={t('admin.members.alone.title')} action={invite}>
                {t('admin.members.alone.text', { company })}
              </EmptyState>
            ) : (
              <section className={styles.section} aria-labelledby={pending}>
                <h2 id={pending} className={styles.sectionTitle}>
                  {t('admin.members.invitations.title')}
                </h2>
                {invitations.length === 0 ? (
                  <p className={styles.muted}>{t('admin.members.invitations.none')}</p>
                ) : (
                  <InvitationTable invitations={invitations} teams={teams.teams} onChange={answer.reload} />
                )}
              </section>
            )}
            {dialog(teams)}
          </>
        )}
      </Loaded>
    </AdminPage>
  )
}
