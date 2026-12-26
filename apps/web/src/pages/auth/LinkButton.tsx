import { Link } from 'react-router'
import buttonStyles from '../../components/Button/Button.module.css'
import { classNames } from '../../components/classNames.ts'
import styles from './auth.module.css'

type LinkButtonProps = { to: string; variant?: 'primary' | 'secondary'; children: string }

/** A link that leads to the next step, and looks like the main action of the screen, which it is. */
export function LinkButton({ to, variant = 'primary', children }: LinkButtonProps) {
  return (
    <Link
      to={to}
      className={classNames(buttonStyles.button, buttonStyles[variant], buttonStyles.fullWidth, styles.linkButton)}
    >
      {children}
    </Link>
  )
}
