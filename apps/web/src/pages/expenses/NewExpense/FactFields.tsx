import { MEALS } from '@reimbear/core'
import { type ReactNode, useState } from 'react'
import { TextField } from '../../../components/index.ts'
import { DateField } from '../../../expenses/index.ts'
import type { Booking } from '../../../expenses/policy/answer.ts'
import { useFactWords } from '../../../expenses/policy/useFactWords.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choice } from './Choice.tsx'
import { CityField } from './CityField.tsx'
import styles from './FactFields.module.css'
import type { FactField } from './facts.ts'
import { type Form, type FormContext, parseNights, problemsOf } from './form.ts'
import page from './NewExpense.module.css'
import { factsFor, isJourney, type PolicyFacts } from './policyUse.ts'
import { ReadMark } from './ReadMark.tsx'
import type { ReadFields } from './useReadFields.ts'
import type { ErrorOf } from './useSending.ts'

type FactFieldsProps = {
  form: Form
  context: FormContext
  /** The kind of the category, or null. */
  kind: string | null
  /** What the policy of the company uses, as far as this page could read it. */
  inPolicy: PolicyFacts
  /** What the policy said of the booking when the expense was last saved. */
  booking: Booking | null
  /** What the server misses, which needs a field even when this page could not read the policy. */
  missing: ReadonlySet<string>
  reading: ReadFields
  error: ErrorOf
  /** What the policy says of the booking now. */
  children: ReactNode
}

/**
 * What the policy asks of an expense, by the kind of its category. A field that the policy does not use is not there,
 * unless something is in it: nothing is kept of an expense that its owner does not see. What was read on the receipt is in
 * them too, and is confirmed or corrected there.
 */
export function FactFields({
  form,
  context,
  kind,
  inPolicy,
  booking,
  missing,
  reading,
  error,
  children,
}: FactFieldsProps) {
  const { t } = useTranslation()
  const words = useFactWords()
  const { edit } = reading
  /** What was read for a fact, and what is still to be said of it. */
  const markOf = (name: FactField) => {
    const value = reading.read?.facts?.[name]?.value
    const text = typeof value === 'object' ? value.name : value === undefined ? null : words.write(name, String(value))
    return <ReadMark name={name} reading={reading} value={text} />
  }
  const used = factsFor(inPolicy, kind)
  const isTrip = isJourney(kind) && (used.length > 0 || booking !== null)
  // A category for flights alone says it already. One for trains and flights leaves the question.
  const travelsBy = form.travelsBy ?? (kind === 'flight' ? 'flight' : null)
  const isFlight = isTrip && travelsBy === 'flight'
  const shows = useShown(`${kind} ${travelsBy}`, {
    city: used.includes('city') || missing.has('city') || form.city !== '',
    nights: used.includes('nights') || missing.has('nights') || form.nights !== null,
    meal: used.includes('meal') || missing.has('meal') || form.meal !== null,
    travelsBy: isTrip || form.travelsBy !== null,
    fromCity: isFlight || form.fromCity !== '',
    toCity: isFlight || form.toCity !== '',
    departsOn: isFlight || form.departsOn !== null,
    bookedOn: form.bookedOn !== null || (isFlight && booking?.missing.includes('booking-day') === true),
  })
  return (
    <>
      {(shows('city') || shows('nights')) && (
        <div className={`${page.wide} ${styles.hotel}`}>
          {shows('city') && (
            <div data-field="city">
              <CityField
                label={t('policy.form.city')}
                city={{ name: form.city, id: form.cityId }}
                onChange={({ name, id }) => edit('city', () => ({ city: name, cityId: id }))}
                error={error('city')}
              />
              {markOf('city')}
            </div>
          )}
          {shows('nights') && (
            <div data-field="nights">
              <Nights
                nights={form.nights}
                onChange={(nights) => edit('nights', () => ({ nights }))}
                error={error('nights')}
              />
              {markOf('nights')}
            </div>
          )}
        </div>
      )}
      {shows('meal') && (
        <div className={page.wide} data-field="meal">
          <Choice
            legend={t('policy.form.meal')}
            options={MEALS.map((value) => ({ value, label: t(`policy.sum.parts.${value}`) }))}
            value={form.meal}
            onChange={(meal) => edit('meal', () => ({ meal }))}
            error={error('meal')}
          />
          {markOf('meal')}
        </div>
      )}
      {JOURNEY.some(shows) && (
        <div className={`${page.wide} ${styles.journey}`}>
          {shows('travelsBy') && (
            <div className={styles.whole} data-field="travelsBy">
              <Choice
                legend={t('policy.form.by.legend')}
                options={(['flight', 'train'] as const).map((value) => ({
                  value,
                  label: t(`policy.form.by.${value}`),
                }))}
                value={travelsBy}
                onChange={(by) => edit('travelsBy', () => ({ travelsBy: by }))}
                error={undefined}
              />
              {/* A category for flights alone shows what was read, although nothing is stored for it. */}
              {(form.travelsBy !== null || travelsBy !== reading.read?.facts?.travelsBy?.value) && markOf('travelsBy')}
            </div>
          )}
          {shows('fromCity') && (
            <div data-field="fromCity">
              <CityField
                label={t('policy.form.from')}
                city={{ name: form.fromCity, id: form.fromCityId }}
                onChange={({ name, id }) => edit('fromCity', () => ({ fromCity: name, fromCityId: id }))}
                error={error('fromCity')}
              />
              {markOf('fromCity')}
            </div>
          )}
          {shows('toCity') && (
            <div data-field="toCity">
              <CityField
                label={t('policy.form.to')}
                city={{ name: form.toCity, id: form.toCityId }}
                onChange={({ name, id }) => edit('toCity', () => ({ toCity: name, toCityId: id }))}
                error={error('toCity')}
                isAtEnd
              />
              {markOf('toCity')}
            </div>
          )}
          {shows('departsOn') && (
            <Day
              part="departsOn"
              label={t('policy.form.departure')}
              form={form}
              context={context}
              onChange={(departsOn) => edit('departsOn', () => ({ departsOn }))}
              error={error('departsOn')}
            >
              {markOf('departsOn')}
            </Day>
          )}
          {shows('bookedOn') && (
            <Day
              part="bookedOn"
              label={t('policy.form.booked')}
              max={context.today}
              form={form}
              context={context}
              onChange={(bookedOn) => edit('bookedOn', () => ({ bookedOn }))}
              error={error('bookedOn')}
            >
              {markOf('bookedOn')}
            </Day>
          )}
          {children && <div className={styles.whole}>{children}</div>}
        </div>
      )}
    </>
  )
}

const JOURNEY = ['travelsBy', 'fromCity', 'toCity', 'departsOn', 'bookedOn'] as const

/** Which fields are there. One that is emptied stays under the hands of the person, until the expense is `about` else. */
function useShown(about: string, needed: Record<FactField, boolean>): (fact: FactField) => boolean {
  const [last, setLast] = useState<{ about: string; facts: readonly FactField[] }>({ about, facts: [] })
  const before = last.about === about ? last.facts : []
  const facts = (Object.keys(needed) as FactField[]).filter((fact) => needed[fact] || before.includes(fact))
  if (last.about !== about || facts.length !== before.length) setLast({ about, facts })
  return (fact) => facts.includes(fact)
}

type NightsProps = { nights: Form['nights']; onChange: (nights: Form['nights']) => void; error: string | undefined }

/** A number of nights. What is none stays in the field, and is said once the person has left it. */
function Nights({ nights, onChange, error }: NightsProps) {
  const { t } = useTranslation()
  const write = (value: Form['nights']) => (typeof value === 'number' ? String(value) : '')
  const [text, setText] = useState(() => write(nights))
  const [isLeft, setLeft] = useState(false)
  // Another number, such as the one that was read on the bill, takes the place of what was typed.
  if (nights !== 'unclear' && nights !== parseNights(text)) setText(write(nights))
  return (
    <TextField
      label={t('policy.form.nights')}
      inputMode="numeric"
      autoComplete="off"
      value={text}
      onChange={({ target }) => {
        setText(target.value)
        setLeft(false)
        onChange(parseNights(target.value))
      }}
      onBlur={() => setLeft(true)}
      error={error ?? (isLeft && nights === 'unclear' ? t('expenses.form.problems.nightsUnclear') : undefined)}
    />
  )
}

type DayProps = {
  part: 'departsOn' | 'bookedOn'
  label: string
  max?: string
  form: Form
  context: FormContext
  onChange: (day: string | null) => void
  error: string | undefined
  /** What was read for it. */
  children: ReactNode
}

/** A day, whose year is only wrong once the person goes on: it starts with zeros while it is typed. */
function Day({ part, label, max, form, context, onChange, error, children }: DayProps) {
  const { t } = useTranslation()
  const [isLeft, setLeft] = useState(false)
  const isUnclear = isLeft && problemsOf(form, context)[part] === 'yearUnclear'
  return (
    <div className={styles.day} data-field={part}>
      <DateField
        label={label}
        value={form[part]}
        max={max}
        onChange={(day) => {
          setLeft(false)
          onChange(day)
        }}
        onBlur={() => setLeft(true)}
        error={error ?? (isUnclear ? t('expenses.form.problems.yearUnclear') : undefined)}
      />
      {children}
    </div>
  )
}
