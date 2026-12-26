import { type ReactNode, useId } from 'react'
import { classNames } from '../../components/classNames.ts'
import styles from './Section.module.css'

/** The part of the gallery for one component, under the name the component has in the code. */
export function Section({ name, children }: { name: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={styles.section}>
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
