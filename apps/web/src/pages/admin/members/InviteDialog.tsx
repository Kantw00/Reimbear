import type { Role } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { Select, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog } from '../actions.tsx'
import styles from '../admin.module.css'
import type { Team } from '../teams.ts'
import { RoleChoice } from './RoleChoice.tsx'

type InviteDialogProps = {
  company: string
  teams: Team[]
  onDone: (email: string) => unknown
  onClose: () => void
}

/** Invites an address, with its roles and, where the company has teams, the team that the person enters. */
export function InviteDialog({ company, teams, onDone, onClose }: InviteDialogProps) {
  const { t } = useTranslation()
  const newcomers = teams.find((team) => team.newcomers)
  const [email, setEmail] = useState('')
  const [roles, setRoles] = useState<Role[]>([])
  const [teamId, setTeamId] = useState(newcomers?.id ?? '')
  const [checked, setChecked] = useState(false)
  const team = teams.find(({ id }) => id === teamId)
  const address = email.trim()

  function send() {
    setChecked(true)
    if (!address.includes('@') || roles.length === 0) return null
    const body = { email: address, roles, ...(team && { teamId: team.id }) }
    return api.POST('/api/invitations', { body })
  }

  return (
    <ActionDialog
      title={t('admin.members.inviteDialog.title', { company })}
      description={t('admin.members.inviteDialog.text')}
      action={t('admin.members.inviteDialog.action')}
      send={send}
      onDone={() => onDone(address)}
      onClose={onClose}
    >
      <TextField
        label={t('admin.members.inviteDialog.email')}
        type="email"
        autoComplete="off"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={checked && !address.includes('@') ? t('admin.members.inviteDialog.emailMissing') : undefined}
      />
      {teams.length > 0 && (
        <div>
          <Select label={t('admin.members.team')} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
            {/* Whoever is invited without a team enters the one for newcomers: "No team" would not be true. */}
            {!newcomers && <option value="">{t('admin.members.inviteDialog.noTeam')}</option>}
            {teams.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          {team && (
            <p className={styles.fieldHint}>
              {team.manager && team.managerValid
                ? t('admin.members.inviteDialog.approver', { name: team.manager.name })
                : t('admin.members.inviteDialog.noApprover')}
            </p>
          )}
        </div>
      )}
      <RoleChoice value={roles} onChange={setRoles} missing={checked} />
    </ActionDialog>
  )
}
