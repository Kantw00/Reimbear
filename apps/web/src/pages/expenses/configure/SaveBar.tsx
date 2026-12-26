import { useRef } from 'react'
import { Button } from '../../../components/index.ts'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'

type SaveBarProps = {
  /** What is not saved, or why it could not be. */
  message: string
  saveLabel: string
  saving: boolean
  onSave: () => void
  onDiscard: () => void
}

/** Stays at the lower edge of the screen while the page holds changes that nobody saved. */
export function SaveBar({ message, saveLabel, saving, onSave, onDiscard }: SaveBarProps) {
  const { t } = useTranslation()
  const bar = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', bar)
  return (
    <div ref={bar} className={styles.saveBar}>
      <p role="status">{message}</p>
      <Button variant="quiet" disabled={saving} onClick={onDiscard}>
        {t('configure.parts.discard')}
      </Button>
      <Button loading={saving} onClick={onSave}>
        {saveLabel}
      </Button>
    </div>
  )
}
