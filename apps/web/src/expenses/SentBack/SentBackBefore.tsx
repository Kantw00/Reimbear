import type { paths } from '@reimbear/api-types'
import { Alert } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'

type Report = Pick<
  paths['/api/reports/{id}']['get']['responses'][200]['content']['application/json'],
  'state' | 'single' | 'steps'
>
type Step = Report['steps'][number]

const SENT_BACK = ['refuse', 'ask-correction', 'return'] as const
export type SentBackStep = Step & { action: (typeof SENT_BACK)[number] }

export const isSentBack = (step: Step): step is SentBackStep => SENT_BACK.some((action) => action === step.action)

type SentBackBeforeProps = {
  report: Report
  /** Writes the day of a moment, as the rest of the page does. */
  dayOf: (moment: string) => string
}

/**
 * For whoever has a report that came back once and was sent again: who sent it back the last time, and why. They compare
 * what was asked with what they see now.
 */
export function SentBackBefore({ report: { state, single, steps }, dayOf }: SentBackBeforeProps) {
  const { t } = useTranslation()
  const back = steps.findLast(isSentBack)
  if (!back || (state !== 'submitted' && state !== 'approved')) return null
  const title = t(`reports.back.${back.action}.${single ? 'expense' : 'report'}`, {
    name: back.by?.name ?? t('reports.someone'),
  })
  return (
    <Alert title={title}>
      {back.reason && (
        <p>
          <q>{back.reason}</q>
        </p>
      )}
      <p>{t('reports.back.before', { day: dayOf(back.at) })}</p>
    </Alert>
  )
}
