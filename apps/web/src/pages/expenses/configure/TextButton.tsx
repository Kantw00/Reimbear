import type { ComponentProps } from 'react'
import styles from './configure.module.css'

/** A quiet action on the line of a list. Its accessible name says what it acts on. */
export function TextButton(button: Omit<ComponentProps<'button'>, 'type' | 'className'>) {
  return <button {...button} type="button" className={styles.textButton} />
}
