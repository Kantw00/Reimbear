import type { Role } from '@reimbear/core'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog } from '../actions.tsx'
import { ROLES } from '../roles.ts'
import type { Member } from '../types.ts'
import type { Reply } from '../useAnswer.ts'
import { LEFT, useOneCompany } from '../useOneCompany.ts'
import { RoleChoice } from './RoleChoice.tsx'

type MemberDialogProps = {
  member: Member
  company: string
  /** Called when the member is no longer as the page shows. */
  onStale: () => unknown
  /** Called with what to tell the person once the change is made. */
  onDone: (message: string) => unknown
  onClose: () => void
}

const toMember = ({ id }: Member) => ({ params: { path: { id } } })

/** The roles that a member has at this moment. */
async function rolesNow({ id }: Member): Promise<Reply<Role[]>> {
  const { data, error } = await api.GET('/api/members')
  if (!data) return { error }
  const found = data.members.find((member) => member.id === id)
  return found ? { data: found.roles } : { error: { code: 'NOT_FOUND' } }
}

/** In place of a refusal: the roles are not those that the choice started from. The dialog shows it itself. */
const CHANGED = { code: 'CHANGED' }

/**
 * Changes what a member may do. The whole list of roles is sent, so it has to start from the roles of this moment: from
 * older ones, it would undo what someone else did meanwhile.
 */
export function RolesDialog({ member, onStale, onDone, onClose }: MemberDialogProps) {
  const { t } = useTranslation()
  const oneCompany = useOneCompany()
  const { name } = member
  const [before, setBefore] = useState(member.roles)
  const [roles, setRoles] = useState(member.roles)
  const [isChanged, setIsChanged] = useState(false)
  const [checked, setChecked] = useState(false)
  const isSent = useRef(false)

  /** Starts the choice again when these are not the roles that it started from, and tells whether it did. */
  function startAgain(now: Role[]): boolean {
    if (ROLES.every((role) => now.includes(role) === before.includes(role))) return false
    setBefore(now)
    setRoles(now)
    setIsChanged(true)
    void onStale()
    return true
  }

  const compare = useEffectEvent((now: Role[]) => {
    // Once the choice is sent, the sending compares.
    if (!isSent.current) startAgain(now)
  })
  useEffect(() => {
    let isOpen = true
    void rolesNow(member).then(({ data }) => {
      if (isOpen && data) compare(data)
    })
    return () => {
      isOpen = false
    }
  }, [member])

  async function sendRoles(): Promise<Reply<unknown>> {
    const isStillThere = oneCompany()
    const { data: now, error } = await rolesNow(member)
    if (!isStillThere()) return { error: LEFT }
    if (!now) return { error }
    if (startAgain(now)) return { error: CHANGED }
    const answer = await api.PATCH('/api/members/{id}', { ...toMember(member), body: { roles, expectedRoles: before } })
    if (codeOf(answer.error) !== 'CHANGED_MEANWHILE' || !isStillThere()) return answer
    // Someone else was quicker by a moment.
    const { data: since } = await rolesNow(member)
    return since && isStillThere() && startAgain(since) ? { error: CHANGED } : answer
  }

  function send() {
    setChecked(true)
    if (roles.length === 0) return null
    isSent.current = true
    setIsChanged(false)
    return sendRoles()
  }

  return (
    <ActionDialog
      title={t('admin.members.rolesDialog.title', { name })}
      action={t('admin.members.rolesDialog.action')}
      send={send}
      onRefused={(error) => error === CHANGED}
      onDone={() => onDone(t('admin.members.rolesDialog.done', { name }))}
      onClose={onClose}
    >
      {isChanged && <Alert kind="warning">{t('admin.members.rolesDialog.changed', { name })}</Alert>}
      <RoleChoice value={roles} onChange={setRoles} missing={checked} />
    </ActionDialog>
  )
}

/** Gives an administrator the way in that stays open when single sign-on fails, or takes it away. */
export function EmergencyDialog({ member, onDone, onClose }: MemberDialogProps) {
  const { t } = useTranslation()
  const { name, emergencyAccess } = member
  const dialog = emergencyAccess ? 'takeDialog' : 'giveDialog'
  return (
    <ActionDialog
      title={t(`admin.members.${dialog}.title`, { name })}
      description={t(`admin.members.${dialog}.text`)}
      action={t(`admin.members.${dialog}.action`)}
      send={() => api.PATCH('/api/members/{id}', { ...toMember(member), body: { emergencyAccess: !emergencyAccess } })}
      onDone={() => onDone(t(`admin.members.${dialog}.done`, { name }))}
      onClose={onClose}
    />
  )
}

export function RemoveDialog({ member, company, onDone, onClose }: MemberDialogProps) {
  const { t } = useTranslation()
  const { name } = member
  return (
    <ActionDialog
      title={t('admin.members.removeDialog.title', { name })}
      description={t('admin.members.removeDialog.text', { name, company })}
      action={t('admin.members.remove')}
      danger
      send={() => api.DELETE('/api/members/{id}', toMember(member))}
      onDone={() => onDone(t('admin.members.removeDialog.done', { name }))}
      onClose={onClose}
    />
  )
}
