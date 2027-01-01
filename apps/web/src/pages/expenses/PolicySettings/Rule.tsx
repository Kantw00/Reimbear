import { type CSSProperties, type ReactNode, useId } from 'react'
import { classNames } from '../../../components/classNames.ts'
import { VisuallyHidden } from '../../../components/index.ts'
import { AmountQuestion } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ChevronDownIcon } from '../../../icons/index.ts'
import { ELSEWHERE, type LevelOrOff, longestIn, twoIn, withAnswer, withLevel } from './draft.ts'
import { useEditing } from './editing.ts'
import styles from './Rule.module.css'

const LEVELS = ['off', 'inform', 'warn', 'block'] as const
/** What is only read, and what is found out when the money is spent, offers less. */
const OFFERED: Readonly<Record<string, readonly LevelOrOff[]>> = {
  hotelBooking: ['off', 'inform'],
  train: ['off', 'inform'],
  shortFlight: ['off', 'inform', 'warn'],
  longFlight: ['off', 'inform', 'warn'],
}

/** Dots, dashes or a full line, as on a road: one may cross the first two, and not the last. */
export function LevelLine({ level, className }: { level: LevelOrOff; className?: string | undefined }) {
  return <span aria-hidden="true" className={classNames(styles.line, className)} data-level={level} />
}

type RuleProps = {
  id: string
  /** What the rule is about, for screen readers. */
  name: string
  children: ReactNode
  /** What belongs to the rule and needs more room than a sentence. */
  below?: ReactNode
  /** What else is to be known about it, shown with the levels. */
  more?: string
  /** Another action, shown with the levels. */
  action?: ReactNode
}

/** A sentence, and at the end of its line what happens when somebody goes further. */
export function Rule({ id, name, children, below, more, action }: RuleProps) {
  const { t } = useTranslation()
  const { draft, saved, isNew, isReadOnly, change, opened, open } = useEditing()
  const panelId = useId()
  const level = draft.levels[id] ?? 'off'
  const before = saved.levels[id]
  const isOpen = opened === id
  const word = t(`configure.parts.levels.${level}`)
  return (
    <li className={styles.rule} data-level={level}>
      <div className={styles.row}>
        <p className={styles.sentence}>{children}</p>
        <span className={styles.end}>
          <LevelLine level={level} />
          {!isNew && before !== undefined && before !== level && (
            <Before>{t(`configure.parts.levels.${before}`)}</Before>
          )}
          {isReadOnly ? (
            <strong className={styles.word}>{word}</strong>
          ) : (
            <button
              type="button"
              className={styles.level}
              aria-label={`${name}: ${word}`}
              aria-expanded={isOpen}
              aria-controls={isOpen ? panelId : undefined}
              onClick={() => open(isOpen ? null : id)}
            >
              {word}
              <ChevronDownIcon size={18} />
            </button>
          )}
        </span>
      </div>
      <GapQuestion gap={id} />
      <WrongText gap={id} />
      {isOpen && (
        <div id={panelId} className={styles.panel}>
          <LevelPick id={id} name={name} level={level} onChange={(next) => change(withLevel(draft, id, next))} />
          {more && <p className={styles.more}>{more}</p>}
          {action}
        </div>
      )}
      {below}
    </li>
  )
}

type LevelPickProps = { id: string; name: string; level: LevelOrOff; onChange: (level: LevelOrOff) => void }

function LevelPick({ id, name, level, onChange }: LevelPickProps) {
  const { t } = useTranslation()
  const group = useId()
  const offered = OFFERED[id] ?? LEVELS
  return (
    <fieldset className={styles.pick}>
      <legend>
        <VisuallyHidden>{t('policySettings.levels.question', { rule: name })}</VisuallyHidden>
      </legend>
      <div className={styles.choices}>
        {offered.map((one) => (
          <label key={one}>
            <input type="radio" name={group} checked={one === level} onChange={() => onChange(one)} />
            <LevelLine level={one} />
            {t(`configure.parts.levels.${one}`)}
          </label>
        ))}
      </div>
      <p>
        {t(`policySettings.levels.long.${level}`)}
        {offered.length === 2 && ` ${t('policySettings.levels.onlyRead')}`}
        {offered.length === 3 && ` ${t('policySettings.levels.neverBlocks')}`}
      </p>
    </fieldset>
  )
}

/** What stood there until now, struck out as on paper. */
function Before({ children }: { children: string }) {
  const { t } = useTranslation()
  return (
    <del className={styles.before}>
      <VisuallyHidden>{t('policySettings.before')} </VisuallyHidden>
      {children}
    </del>
  )
}

/** What a gap needs, once somebody tried to save without it. */
export function WrongText({ gap }: { gap: string }) {
  const { t } = useTranslation()
  const { draft, wrong, errorId, context } = useEditing()
  const kind = wrong[gap]
  if (kind === undefined) return null
  return (
    <p id={errorId(gap)} className={styles.wrong}>
      {kind === 'distance'
        ? t(`policySettings.wrong.distance.${context.distanceUnit}`, { most: longestIn(context.distanceUnit) })
        : kind === 'two'
          ? t('expenses.parts.amount.unanswered', { text: (draft.gaps[gap] ?? '').trim() })
          : t(`policySettings.wrong.${kind}`)}
    </p>
  )
}

/** Asks which of two amounts is meant in a gap: `1,284` in dinars is 1.284 or 1284. It stands under the sentence. */
export function GapQuestion({ gap }: { gap: string }) {
  const { draft, context, fieldId, isReadOnly, change } = useEditing()
  if (isReadOnly) return null
  return (
    <AmountQuestion
      id={`${fieldId(gap)}.question`}
      className={styles.question}
      between={twoIn(draft, gap, context)}
      currency={context.currency}
      onAnswer={(amount) => {
        change(withAnswer(draft, gap, amount, context))
        // The answers go away, and the focus with them.
        document.getElementById(fieldId(gap))?.focus()
      }}
    />
  )
}

type GapProps = { id: string; label: string; className?: string | undefined }

/** A gap of the sheet that is filled in with a number. */
export function Gap({ id, label, className }: GapProps) {
  const { draft, saved, isNew, isReadOnly, wrong, errorId, fieldId, change } = useEditing()
  const value = draft.gaps[id] ?? ''
  const before = saved.gaps[id] ?? ''
  const size = { '--characters': Math.max(value.length, 2) } as CSSProperties
  if (isReadOnly) return <strong className={className}>{value || '–'}</strong>
  return (
    <span className={classNames(styles.gap, className)}>
      {/* The amount of a night can be there before the policy. */}
      {(!isNew || id === ELSEWHERE) && before !== '' && before !== value && <Before>{before}</Before>}
      <input
        id={fieldId(id)}
        style={size}
        aria-label={label}
        aria-invalid={wrong[id] !== undefined || undefined}
        aria-describedby={wrong[id] === undefined ? undefined : errorId(id)}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => change({ gaps: { ...draft.gaps, [id]: event.target.value } })}
      />
    </span>
  )
}

type WordGapProps = { id: string; label: string; words: readonly { value: string; text: string }[] }

/** A gap that takes one of a few words. */
export function WordGap({ id, label, words }: WordGapProps) {
  const { draft, saved, isNew, isReadOnly, change } = useEditing()
  const value = draft.gaps[id] ?? ''
  const before = saved.gaps[id]
  const textOf = (one: string) => words.find((word) => word.value === one)?.text ?? ''
  if (isReadOnly) return <strong>{textOf(value)}</strong>
  return (
    <span className={styles.gap}>
      {!isNew && before !== undefined && before !== value && <Before>{textOf(before)}</Before>}
      <span className={styles.words}>
        <select
          aria-label={label}
          value={value}
          onChange={(event) => change({ gaps: { ...draft.gaps, [id]: event.target.value } })}
        >
          {words.map((word) => (
            <option key={word.value} value={word.value}>
              {word.text}
            </option>
          ))}
        </select>
        <ChevronDownIcon size={16} />
      </span>
    </span>
  )
}
