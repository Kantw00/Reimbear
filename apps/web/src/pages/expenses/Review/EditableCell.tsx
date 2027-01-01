import { formatFigures, isTwoAmounts, minorDigits } from '@reimbear/core'
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { Spinner } from '../../../components/index.ts'
import { AmountQuestion, isAtQuestion, useReadAmount } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Review.module.css'
import { useRoom } from './useRoom.ts'

type EditableProps = {
  /** The name of the column, for the arrows of the table. */
  column: string
  /** What the value is, such as "Account of Hotel Seeblume". It names the field. */
  label: string
  /** The value in words, for those who hear the button without the column. */
  words: string
  /** The value as it is drawn. */
  children: ReactNode
  /**
   * A change of this expense is on its way. Until the server has it, the cell shows what was there before. It opens all
   * the same: what is typed next waits for its turn.
   */
  saving: boolean
  /** Something is missing here. */
  marked?: boolean
  field: (control: Control) => ReactNode
}

type Control = {
  /** Whether the edit began with the pointer, and no key was used since. */
  byPointer: () => boolean
  /** Closes the field. The focus goes back to the cell when a key closed it. */
  leave: () => void
}

/**
 * A value that looks like text until someone edits it: Enter or a press opens its field, Enter there or going elsewhere
 * saves, Escape leaves it as it was.
 */
function EditableCell({ column, label, words, children, saving, marked = false, field }: EditableProps) {
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const isByPointer = useRef(false)
  const wasOpen = useRef(false)
  const wasClosedByKey = useRef(false)

  useLayoutEffect(() => {
    if (isOpen || !wasOpen.current) return
    wasOpen.current = false
    if (wasClosedByKey.current) button.current?.focus()
    // The Tab key would find no way into the table: the cell was its stop, and comes back as a new button.
    else if (!button.current?.closest('table')?.querySelector('[data-stop][tabindex="0"]')) {
      button.current?.setAttribute('tabindex', '0')
    }
    wasClosedByKey.current = false
  }, [isOpen])

  if (isOpen) {
    return (
      // The keys of the field are its own: the table does not move while something is typed.
      <div
        className={styles.editing}
        onPointerDown={() => {
          isByPointer.current = true
        }}
        onKeyDownCapture={(event) => {
          isByPointer.current = false
          const presses = event.key === ' ' && event.target instanceof HTMLButtonElement
          wasClosedByKey.current = event.key === 'Enter' || event.key === 'Escape' || presses
        }}
      >
        {field({ byPointer: () => isByPointer.current, leave: () => setOpen(false) })}
      </div>
    )
  }
  return (
    <button
      ref={button}
      type="button"
      data-stop={column}
      tabIndex={-1}
      className={styles.value}
      data-marked={marked || undefined}
      aria-label={`${label}: ${words}`}
      aria-busy={saving || undefined}
      title={words}
      onClick={(event) => {
        // A key that presses a button counts no press of the pointer.
        isByPointer.current = event.detail > 0
        wasOpen.current = true
        setOpen(true)
      }}
    >
      {children}
      {saving && <Spinner decorative />}
    </button>
  )
}

type Option = { value: string; label: string }

type ChoiceCellProps = Omit<EditableProps, 'field' | 'words'> & {
  words: string
  value: string
  options: readonly Option[]
  /** Called when the field opens, for options that are asked for only then. */
  onOpen?: () => void
  /** Called with what was chosen, also when it is what was there: a change that is on its way may replace that. */
  onSave: (value: string) => void
}

/** A value that is one of a few. */
export function ChoiceCell({ value, options, onOpen, onSave, ...cell }: ChoiceCellProps) {
  return (
    <EditableCell
      {...cell}
      field={(control) => (
        <ChoiceField label={cell.label} value={value} options={options} onOpen={onOpen} onSave={onSave} {...control} />
      )}
    />
  )
}

type ChoiceFieldProps = Control & {
  label: string
  value: string
  options: readonly Option[]
  onOpen: (() => void) | undefined
  onSave: (value: string) => void
}

function ChoiceField({ label, value, options, onOpen, onSave, byPointer, leave }: ChoiceFieldProps) {
  /** Null until something is chosen: the value can still change behind an open field. */
  const [chosen, setChosen] = useState<string | null>(null)
  const field = useRef<HTMLSelectElement>(null)
  const close = useClosing(leave)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the field opens
  useLayoutEffect(() => {
    onOpen?.()
    field.current?.focus()
    // One press shows the choices. Browsers that cannot do it, or refuse, wait for a second one.
    try {
      if (byPointer()) field.current?.showPicker?.()
    } catch {}
  }, [])

  const save = (next: string | null) => {
    close(() => next !== null && onSave(next))
    return true
  }
  return (
    <select
      ref={field}
      aria-label={label}
      value={chosen ?? value}
      onChange={(event) => {
        setChosen(event.target.value)
        // The arrows go through the choices one by one: only a press says that this is the one.
        if (byPointer()) save(event.target.value)
      }}
      onKeyDown={(event) =>
        onFieldKey(
          event,
          () => save(chosen),
          () => close(),
        )
      }
      onBlur={() => save(chosen)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

type FigureCellProps = Omit<EditableProps, 'field'> & {
  /** In the smallest unit of `currency`. */
  value: number
  currency: string
  /** The largest amount that makes sense here. */
  most: number
  /** Called with what was typed, also when it is what was there: a change that is on its way may replace that. */
  onSave: (value: number) => void
}

/** An amount in a cell. It is typed as everywhere else, in any of the four languages. */
export function FigureCell({ value, currency, most, onSave, ...cell }: FigureCellProps) {
  const { t } = useTranslation()
  return (
    <EditableCell
      {...cell}
      field={(control) => (
        <FigureField
          label={t('accounting.review.inCurrency', { what: cell.label, currency })}
          value={value}
          currency={currency}
          most={most}
          onSave={onSave}
          {...control}
        />
      )}
    />
  )
}

type FigureFieldProps = Control & Pick<FigureCellProps, 'value' | 'currency' | 'most' | 'onSave' | 'label'>

function FigureField({ label, value, currency, most, onSave, leave }: FigureFieldProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const readAmount = useReadAmount()
  const errorId = useId()
  const questionId = useId()
  /** Null until something is typed: the value can still change behind an open field. */
  const [text, setText] = useState<string | null>(null)
  const written = formatFigures(value, currency, locale, { grouped: false })
  const [isWrong, setWrong] = useState(false)
  /** What the text means once the person was asked. */
  const [answer, setAnswer] = useState<number | null>(null)
  const read = text === null ? null : (answer ?? readAmount(text, currency))
  const between = isTwoAmounts(read) ? read : null
  const field = useRef<HTMLInputElement>(null)
  const beside = useRef<HTMLDivElement>(null)
  useRoom(field, beside, isWrong || between !== null ? `${isWrong} ${between !== null}` : null)
  const close = useClosing(leave)

  useLayoutEffect(() => field.current?.focus(), [])
  // What is typed takes the place of the value, also of one that came while the field was open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selected again when the value is another one
  useLayoutEffect(() => {
    if (text === null) field.current?.select()
  }, [written])

  function save() {
    if (text === null) {
      close()
      return true
    }
    return saveAmount(typeof read === 'number' ? read : null)
  }
  function saveAmount(amount: number | null) {
    const isRight = amount !== null && amount <= most
    if (isRight) close(() => onSave(amount))
    else setWrong(true)
    return isRight
  }
  /** Saves with the Enter key. When there is a question, the key goes to its first answer instead. */
  function enter() {
    if (between === null) return save()
    document.getElementById(questionId)?.querySelector('button')?.focus()
    return false
  }
  const leaveFor = (next: EventTarget | null) => {
    if (next !== field.current && !isAtQuestion(questionId, next)) save()
  }
  return (
    <>
      <input
        ref={field}
        aria-label={label}
        aria-invalid={isWrong || undefined}
        aria-describedby={isWrong ? errorId : undefined}
        inputMode={minorDigits(currency) === 0 ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={text ?? written}
        onChange={(event) => {
          setText(event.target.value)
          setAnswer(null)
          setWrong(false)
        }}
        onKeyDown={(event) => onFieldKey(event, enter, () => close())}
        onBlur={(event) => leaveFor(event.relatedTarget)}
      />
      <div ref={beside} className={styles.beside}>
        {isWrong && (
          <span id={errorId} role="alert" className={styles.wrong}>
            {between === null
              ? t('accounting.review.wrongVat', { currency, most: formatFigures(most, currency, locale) })
              : t('expenses.parts.amount.unanswered', { text: text?.trim() })}
          </span>
        )}
        <AmountQuestion
          id={questionId}
          className={styles.asks}
          between={between}
          currency={currency}
          onLeave={leaveFor}
          onCancel={() => close()}
          onAnswer={(amount) => {
            if (saveAmount(amount)) return
            setText(formatFigures(amount, currency, locale, { grouped: false }))
            setAnswer(amount)
            field.current?.focus()
          }}
        />
      </div>
    </>
  )
}

/** Closes a field once: a field that is taken away also loses the focus, which would save it a second time. */
function useClosing(leave: () => void) {
  const isClosed = useRef(false)
  return (last?: () => void) => {
    if (isClosed.current) return
    isClosed.current = true
    last?.()
    leave()
  }
}

/**
 * Enter saves and Escape leaves. With Ctrl, Enter goes on to the table, which then ends the review: not so when what is
 * typed cannot be saved.
 */
function onFieldKey(event: KeyboardEvent, save: () => boolean, cancel: () => void): void {
  if (event.key === 'Enter') {
    if (!save()) event.stopPropagation()
  } else if (event.key === 'Escape') cancel()
  else return
  event.preventDefault()
}
