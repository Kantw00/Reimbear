import { type ReactNode, useId } from 'react'
import { classNames } from '../../components/classNames.ts'
import styles from './Section.module.css'

type SectionProps = {
  name: string
  /** Puts the name above the examples on every screen, for examples that need the whole width. */
  stacked?: boolean
  children: ReactNode
}

/** The part of the gallery for one component, under the name the component has in the code. */
export function Section({ name, stacked = false, children }: SectionProps) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={classNames(styles.section, stacked && styles.stacked)}>
      <h2 id={id} className={styles.name}>
        {name}
      </h2>
      <div className={styles.examples}>{children}</div>
    </section>
  )
}

type ExampleProps = {
  /** The state or the kind that the example shows. */
  label: string
  /** For a component that fills its container, such as a field. */
  stretch?: boolean
  /** Takes the whole row. */
  wide?: boolean
  children: ReactNode
}

/** One state of a component, under a label that names the state. */
export function Example({ label, stretch = false, wide = false, children }: ExampleProps) {
  return (
    <div className={classNames(styles.example, stretch && styles.stretch, wide && styles.wide)}>
      <p className={styles.label}>{label}</p>
      {children}
    </div>
  )
}
