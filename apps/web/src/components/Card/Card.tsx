import { type ComponentProps, useId } from 'react'
import { classNames } from '../classNames.ts'
import styles from './Card.module.css'

type CardProps = Omit<ComponentProps<'div'>, 'title'> & {
  /** With a title, the card is a named part of the page that a screen reader can jump to. */
  title?: string
  /** The heading level of the title, from its place in the outline of the page. */
  titleLevel?: 2 | 3 | 4
}

/** A panel that groups what belongs together. */
export function Card({ title, titleLevel = 2, className, children, ...rest }: CardProps) {
  const titleId = useId()
  if (title === undefined) {
    return (
      <div {...rest} className={classNames(styles.card, className)}>
        {children}
      </div>
    )
  }
  const Heading = `h${titleLevel}` as const
  return (
    <section {...rest} aria-labelledby={titleId} className={classNames(styles.card, className)}>
      <Heading id={titleId} className={styles.title}>
        {title}
      </Heading>
      {children}
    </section>
  )
}
