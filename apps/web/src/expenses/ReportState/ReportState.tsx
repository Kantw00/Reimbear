import type { ReportState as State } from '@reimbear/core'
import type { ComponentProps } from 'react'
import { Badge } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'

const TONES = {
  draft: 'neutral',
  submitted: 'accent',
  approved: 'accent',
  reviewed: 'accent',
  exported: 'accent',
  reimbursed: 'success',
} as const satisfies Record<State, ComponentProps<typeof Badge>['tone']>

/** Where a report stands, or an expense that was sent on its own: the same words fit both. */
export function ReportState({ state, className }: { state: State; className?: string | undefined }) {
  const { t } = useTranslation()
  return (
    <Badge tone={TONES[state]} className={className}>
      {t(`expenses.parts.states.${state}`)}
    </Badge>
  )
}
