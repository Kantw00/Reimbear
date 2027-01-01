import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { Trans } from 'react-i18next'
import { VisuallyHidden } from '../../../components/index.ts'
import type { Booking } from '../../../expenses/policy/answer.ts'
import { BookingSlip } from '../../../expenses/policy/BookingSlip.tsx'
import { PolicyNote } from '../../../expenses/policy/PolicyNote.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import type { Expense, Form } from './form.ts'

type BookingAnswerProps = {
  form: Form
  /** The expense as the server has it. */
  expense: Expense
  booking: Booking
  isNew: boolean
  /** Where the reason is written, or when it will be asked for. */
  reason: ReactNode
}

/**
 * What the policy says of the day on which a flight was booked. Where its rule only informs, nothing is asked and nothing
 * is marked: the ticket is bought.
 */
export function BookingAnswer(props: BookingAnswerProps) {
  const { t } = useTranslation()
  const { booking, isNew } = props
  const isAsked = booking.late && booking.level !== 'inform'
  return (
    <div data-field="booking">
      <Answer {...props} />
      <VisuallyHidden>
        <span role="status">
          {isNew &&
            isAsked &&
            t('policy.form.said.why', { above: t('policy.booked.title', { count: booking.days ?? 0 }) })}
        </span>
      </VisuallyHidden>
    </div>
  )
}

function Answer({ form, expense, booking, isNew, reason }: BookingAnswerProps) {
  const { t } = useTranslation()
  const { level, flight, asked, days, late } = booking
  if (booking.missing.length > 0) {
    const question = questionOf(booking, form, expense, t)
    return question && <PolicyNote>{question}</PolicyNote>
  }
  if (days === null) return null
  if (!late) {
    return (
      <PolicyNote>
        {t('policy.booked.title', { count: days })}.{' '}
        {flight === null || asked === null ? t('policy.booked.enough') : t(`policy.booked.${flight}`, { count: asked })}
      </PolicyNote>
    )
  }
  if (level !== 'inform') {
    return (
      <BookingSlip booking={booking} expense={expense} heading="h2" isNew={isNew}>
        {reason}
      </BookingSlip>
    )
  }
  if (flight === null || asked === null) return null
  return (
    <PolicyNote>
      <Trans t={t} i18nKey={`policy.booked.late.${flight}`} count={asked} />{' '}
      {t('policy.booked.late.was', { count: days })}
    </PolicyNote>
  )
}

/** What is still open of what the policy has to know, in the order of the fields. */
function questionOf({ missing }: Booking, form: Form, expense: Expense, t: TFunction): string | null {
  const isNamed = form.fromCity.trim() !== '' && form.toCity.trim() !== ''
  // What was typed since is not judged yet.
  const areJudged = form.fromCity === expense.fromCity && form.toCity === expense.toCity
  for (const fact of ['travels-by', 'cities', 'departure', 'booking-day'] as const) {
    if (!missing.includes(fact)) continue
    if (fact === 'travels-by' && form.travelsBy === null) return t('policy.booked.ask.travels-by')
    if (fact === 'cities' && !isNamed) return t('policy.booked.ask.cities')
    if (fact === 'cities' && areJudged) return t('policy.booked.ask.citiesUnknown')
    if (fact === 'departure' && form.departsOn === null) return t('policy.booked.ask.departure')
    if (fact === 'booking-day' && form.bookedOn === null) return t('policy.booked.ask.booking-day')
    // Nobody books after the departure, so a day that was given and still misses can only be that.
    if (fact === 'booking-day' && form.bookedOn === expense.bookedOn) return t('policy.booked.ask.after')
  }
  return null
}
