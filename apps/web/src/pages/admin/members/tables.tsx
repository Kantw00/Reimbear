import { api } from '../../../api/client.ts'
import { Badge, Table, type TableColumn, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { SecurityIcon } from '../../../icons/index.ts'
import { ActionButton, RowAction } from '../actions.tsx'
import styles from '../admin.module.css'
import { useRoleNames } from '../roles.ts'
import type { Team, Teams } from '../teams.ts'
import type { Invitation, Member } from '../types.ts'
import { useCompanyFormats } from '../useFormats.ts'

/** The column that names the team of each row, where the company has teams. */
function useTeamColumn<Row>(teams: Team[], teamOf: (row: Row) => string | null | undefined): TableColumn<Row>[] {
  const { t } = useTranslation()
  if (teams.length === 0) return []
  return [
    {
      id: 'team',
      header: t('admin.members.team'),
      cell: (row) => {
        const team = teams.find(({ id }) => id === teamOf(row))
        return team && words(team.name)
      },
    },
  ]
}

/** A text of any length. It wraps, so that it can always be read whole. */
const words = (text: string) => <span className={styles.words}>{text}</span>

export type MemberAction = 'emergency' | 'roles' | 'remove'

type MemberTableProps = {
  members: Member[]
  teams: Teams
  onAction: (action: MemberAction, member: Member) => void
}

/** The people of the company, each with the address under the name. */
export function MemberTable({ members, teams: { teams, teamOf }, onAction }: MemberTableProps) {
  const { t } = useTranslation()
  const roleNames = useRoleNames()
  const team = useTeamColumn<Member>(teams, ({ userId }) => teamOf.get(userId))
  return (
    <Table
      caption={t('admin.members.title')}
      hideCaption
      className={styles.lines}
      rows={members}
      rowKey={({ id }) => id}
      columns={[
        {
          id: 'name',
          header: t('admin.members.nameAndAddress'),
          cell: ({ name, email, emergencyAccess }) => (
            <span className={`${styles.words} ${styles.person}`}>
              <span>{name}</span>
              {emergencyAccess && <Badge icon={<SecurityIcon />}>{t('admin.members.emergencyAccess')}</Badge>}
              <span className={styles.address}>{email}</span>
            </span>
          ),
        },
        { id: 'roles', header: t('admin.members.roles'), cell: ({ roles }) => words(roleNames(roles)) },
        ...team,
        {
          id: 'secondFactor',
          header: t('admin.members.secondFactor'),
          cell: ({ hasSecondFactor }) =>
            hasSecondFactor ? (
              t('admin.members.secondFactorSet')
            ) : (
              <Badge tone="warning">{t('admin.members.secondFactorNotSet')}</Badge>
            ),
        },
        {
          id: 'actions',
          header: t('admin.actions'),
          align: 'end',
          cell: (member) => <MemberActions member={member} onAction={onAction} />,
        },
      ]}
    />
  )
}

function MemberActions({ member, onAction }: { member: Member; onAction: MemberTableProps['onAction'] }) {
  const { t } = useTranslation()
  const { name, roles, emergencyAccess } = member
  return (
    <span className={styles.rowActions}>
      {roles.includes('admin') && (
        <RowAction
          aria-label={t(
            emergencyAccess ? 'admin.members.takeEmergencyAccessFrom' : 'admin.members.giveEmergencyAccessTo',
            { name },
          )}
          onClick={() => onAction('emergency', member)}
        >
          {t('admin.members.emergencyAccess')}
        </RowAction>
      )}
      <RowAction aria-label={t('admin.members.changeRolesOf', { name })} onClick={() => onAction('roles', member)}>
        {t('admin.members.changeRoles')}
      </RowAction>
      <RowAction aria-label={t('admin.members.removeName', { name })} onClick={() => onAction('remove', member)}>
        {t('admin.members.remove')}
      </RowAction>
    </span>
  )
}

type InvitationTableProps = { invitations: Invitation[]; teams: Team[]; onChange: () => unknown }

/** The invitations that nobody has accepted yet. */
export function InvitationTable({ invitations, teams, onChange }: InvitationTableProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const formats = useCompanyFormats()
  const roleNames = useRoleNames()
  const team = useTeamColumn<Invitation>(teams, ({ teamId }) => teamId)

  function done(message: string) {
    toast.show({ kind: 'success', message })
    onChange()
  }

  const actions = ({ id, email }: Invitation) => (
    <span className={styles.rowActions}>
      <ActionButton
        variant="quiet"
        className={styles.rowAction}
        aria-label={t('admin.members.invitations.resendTo', { email })}
        send={() => api.POST('/api/invitations/{id}/resend', { params: { path: { id } } })}
        onDone={() => done(t('admin.members.invitations.resent', { email }))}
      >
        {t('admin.members.invitations.resend')}
      </ActionButton>
      <ActionButton
        variant="quiet"
        className={styles.rowAction}
        aria-label={t('admin.members.invitations.cancelOf', { email })}
        send={() => api.DELETE('/api/invitations/{id}', { params: { path: { id } } })}
        onDone={() => done(t('admin.members.invitations.cancelled', { email }))}
      >
        {t('admin.members.invitations.cancel')}
      </ActionButton>
    </span>
  )

  return (
    <Table
      caption={t('admin.members.invitations.title')}
      hideCaption
      className={styles.lines}
      rows={invitations}
      rowKey={({ id }) => id}
      columns={[
        { id: 'email', header: t('admin.members.address'), cell: ({ email }) => words(email) },
        { id: 'roles', header: t('admin.members.roles'), cell: ({ roles }) => words(roleNames(roles)) },
        ...team,
        { id: 'until', header: t('admin.members.invitations.until'), cell: ({ expiresAt }) => formats.day(expiresAt) },
        { id: 'actions', header: t('admin.actions'), align: 'end', cell: actions },
      ]}
    />
  )
}
