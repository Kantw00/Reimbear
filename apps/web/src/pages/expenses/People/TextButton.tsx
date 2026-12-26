import type { ComponentProps } from 'react'
import { classNames } from '../../../components/classNames.ts'
import styles from './TextButton.module.css'

/** An action beside what it changes, as quiet as a link: a working list has too many of them for real buttons. */
export function TextButton({ className, ...button }: ComponentProps<'button'>) {
  return <button {...button} type="button" className={classNames(styles.button, className)} />
}
