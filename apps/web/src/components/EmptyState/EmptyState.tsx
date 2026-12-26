import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { ApprovedBear, EmptyBear, ErrorBear, OfflineBear } from '../../illustrations/index.ts'
import { useShowBear } from '../../theme/ThemeProvider.tsx'
import { classNames } from '../classNames.ts'
import styles from './EmptyState.module.css'

const SCENES = { empty: EmptyBear, approved: ApprovedBear, error: ErrorBear, offline: OfflineBear }

type EmptyStateProps = {
  /**
   * The bear scene for the moment: `empty` when a list has nothing in it yet, `approved` when something the person
   * was waiting for went well, `error` when an action failed and they have to do something, `offline` when there is
   * no network. `null` hides the bear. So does the look of a company that asked for it, on every screen.
   */
  illustration?: keyof typeof SCENES | null
  title: string
  /** The heading level of the title, from its place in the outline of the page. */
  titleLevel?: 1 | 2 | 3
  /** One sentence: what happened, then what to do. */
  children: ReactNode
  /** One button, whose label names the action. */
  action?: ReactNode
  className?: string | undefined
}

/**
 * What a screen shows in place of content that is not there: a bear scene, a title, one sentence and one button.
 * The words say everything, so the screen still makes sense without the bear.
 */
export function EmptyState({
  illustration = 'empty',
  title,
  titleLevel = 2,
  children,
  action,
  className,
}: EmptyStateProps) {
  const { t } = useTranslation()
  const showBear = useShowBear()
  const Scene = illustration === null || !showBear ? null : SCENES[illustration]
  const Heading = `h${titleLevel}` as const
  return (
    <div className={classNames(styles.wrap, className)}>
      <div className={styles.state}>
        {Scene && illustration && <Scene title={t(`illustration.${illustration}`)} className={styles.scene} />}
        <div className={styles.words}>
          <Heading className={styles.title}>{title}</Heading>
          <p>{children}</p>
          {action && <div className={styles.action}>{action}</div>}
        </div>
      </div>
    </div>
  )
}
