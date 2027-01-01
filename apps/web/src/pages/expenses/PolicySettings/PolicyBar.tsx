import { useRef } from 'react'
import { Button } from '../../../components/index.ts'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './PolicyBar.module.css'

type PolicyBarProps = {
  /** What is not saved, or why it could not be. */
  message: string
  isSaving: boolean
  onSave: () => void
  onDiscard: () => void
}

/** `SaveBar` of the settings, which on a phone takes the whole width: the message above, the two buttons side by side. */
export function PolicyBar({ message, isSaving, onSave, onDiscard }: PolicyBarProps) {
  const { t } = useTranslation()
  const bar = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', bar)
  return (
    <div ref={bar} className={styles.bar}>
      <p role="status">{message}</p>
      <Button variant="quiet" disabled={isSaving} onClick={onDiscard}>
        {t('configure.parts.discard')}
      </Button>
      <Button loading={isSaving} onClick={onSave}>
        {t('policySettings.save')}
      </Button>
    </div>
  )
}
