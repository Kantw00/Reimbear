import type { ComponentProps } from 'react'
import { VisuallyHidden } from '../../../components/index.ts'
import styles from './TextButton.module.css'

type TextButtonProps = Omit<ComponentProps<'button'>, 'type' | 'className'> & {
  /** What the button acts on, for screen readers, where the line around it says it to the eye. */
  of?: string
}

/** An action on a line of a list. It looks like a link, and leaves the line as high as a finger needs. */
export function TextButton({ of, children, ...rest }: TextButtonProps) {
  return (
    <button {...rest} type="button" className={styles.button}>
      {children}
      {of && (
        <>
          {' '}
          <VisuallyHidden>{of}</VisuallyHidden>
        </>
      )}
    </button>
  )
}
