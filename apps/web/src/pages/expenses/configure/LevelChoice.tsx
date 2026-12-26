import type { Level } from '@reimbear/core'
import { useId } from 'react'
import { classNames } from '../../../components/classNames.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'

export type LevelOrOff = Level | 'off'

/** What a rule does, in one word. */
export function LevelWord({ level }: { level: LevelOrOff }) {
  return (
    <span className={styles.level} data-level={level}>
      <LevelText level={level} />
    </span>
  )
}

function LevelText({ level }: { level: LevelOrOff }) {
  const { t } = useTranslation()
  return t(`configure.parts.levels.${level}`)
}

type LevelChoiceProps<Choice extends LevelOrOff> = {
  /** What the choice is about. */
  name: string
  hideName?: boolean
  levels: readonly Choice[]
  level: LevelOrOff
  onChange: (level: Choice) => void
}

export function LevelChoice<Choice extends LevelOrOff>({
  name,
  hideName = false,
  levels,
  level,
  onChange,
}: LevelChoiceProps<Choice>) {
  const group = useId()
  return (
    <fieldset className={styles.levels}>
      <legend className={classNames(hideName && styles.hidden)}>{name}</legend>
      <div>
        {levels.map((one) => (
          <label key={one} data-level={one}>
            <input type="radio" name={group} checked={one === level} onChange={() => onChange(one)} />
            <LevelText level={one} />
          </label>
        ))}
      </div>
    </fieldset>
  )
}
