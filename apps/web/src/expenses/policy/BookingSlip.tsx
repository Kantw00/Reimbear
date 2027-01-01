import type { ReactNode } from 'react'
import { writeDay } from '../../i18n/days.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import type { Booking } from './answer.ts'
import { Slip } from './Slip.tsx'

type BookingSlipProps = {
  booking: Booking
  expense: { bookedOn: string | null; departsOn: string | null }
  heading: 'h2' | 'h3'
  isNew?: boolean
  children?: ReactNode
}

/** A flight that was certainly booked later than the policy asks for, where its rule warns. */
export function BookingSlip({ booking, expense, heading, isNew = false, children }: BookingSlipProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { level, flight, asked, days, lastDay } = booking
  const rows = [
    [t('policy.booked.on'), expense.bookedOn],
    [t('policy.booked.lastDay'), lastDay],
    [t('policy.booked.departure'), expense.departsOn],
  ] as const
  return (
    <Slip
      label={t('policy.booked.label')}
      level={level}
      title={t('policy.booked.title', { count: days ?? 0 })}
      heading={heading}
      isNew={isNew}
      figures={
        <>
          {flight !== null && asked !== null && <p>{t(`policy.booked.${flight}`, { count: asked })}</p>}
          <table>
            <tbody>
              {rows.map(
                ([label, day]) =>
                  day !== null && (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{writeDay(day, locale, { month: 'short' })}</td>
                    </tr>
                  ),
              )}
            </tbody>
          </table>
        </>
      }
    >
      {children}
    </Slip>
  )
}
