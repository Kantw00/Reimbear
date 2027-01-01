import { lastDayToBook } from '@reimbear/core'
import type { RefObject } from 'react'
import { useCompanyToday } from '../../../api/companyTime.ts'
import { DateField } from '../../../expenses/index.ts'
import { limitParts, writeAbout } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { AmountFigure, DaysFigure, PolicyLine } from './PolicyLine.tsx'
import { MEAL_SUBJECTS, type PolicySheet, type Trip } from './policyRoutes.ts'
import styles from './Slip.module.css'
import { useWords, type Words } from './useWords.ts'

type SlipProps = {
  trip: Trip
  sheet: PolicySheet
  departure: string | null
  onDeparture: (day: string | null) => void
  title: RefObject<HTMLHeadingElement | null>
}

/** What one may spend on a trip there, printed like a receipt before anything is bought. */
export function Slip({ trip, sheet, departure, onDeparture, title }: SlipProps) {
  const { t } = useTranslation()
  const words = useWords(trip)
  const { place, night, train, flights, meals } = trip
  const name = place ? (place.city ?? place.countryName) : t('policy.page.elsewhere')
  const ofTeam = teamNote(trip)
  return (
    <article className={styles.slip} aria-label={t('policy.page.slip.label', { place: name })}>
      <header className={styles.place}>
        <h2 ref={title} tabIndex={-1}>
          {name}
        </h2>
        <p>{useWhere(trip, words)}</p>
        {ofTeam && <p className={styles.team}>{t(`policy.page.slip.${ofTeam}`, { team: trip.team })}</p>}
      </header>
      <dl>
        {night && <Hotel trip={trip} night={night} hasPlaces={sheet.nights.places > 0} />}
        {train && (
          <PolicyLine
            name={t('policy.page.line.train')}
            figure={
              train.travelClass && <strong className={styles.second}>{words.trainClass(train.travelClass)}</strong>
            }
          />
        )}
        {flights.map((flight) => (
          <FlightLine
            key={flight.length}
            flight={flight}
            isEither={flights.length > 1}
            words={words}
            departure={departure}
            onDeparture={onDeparture}
          />
        ))}
        {meals && <Meals meals={meals} currency={trip.currency} />}
      </dl>
    </article>
  )
}

/** The line under the name: the country, and how far it is. */
function useWhere({ place, from }: Trip, words: Words): string {
  const { t } = useTranslation()
  if (place === null) return t('policy.page.slip.anywhere')
  if (place.city === null) return t('policy.page.slip.country')
  const { city, region, countryName, distanceKm } = place
  return [
    region,
    countryName !== city && countryName,
    distanceKm && from && t('policy.page.slip.distance', { distance: words.distance(distanceKm), city: from }),
  ]
    .filter(Boolean)
    .join(', ')
}

/** Says that something on the slip is that of the team, or null when it is the same for everybody. */
function teamNote({ team, night, meals, flights }: Trip): 'teamAmounts' | 'teamClass' | null {
  if (team === null) return null
  if (night?.isOfTeam || (meals && MEAL_SUBJECTS.some((each) => meals[each]?.isOfTeam))) return 'teamAmounts'
  return flights.some(({ isOfTeam }) => isOfTeam) ? 'teamClass' : null
}

type HotelProps = { trip: Trip; night: NonNullable<Trip['night']>; hasPlaces: boolean }

function Hotel({ trip: { place, currency, hotelDays }, night, hasPlaces }: HotelProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { amount, by, about } = night
  const [city, country] = [place?.city ?? place?.countryName, place?.countryName]
  const isOfCountry = by === 'country' && place?.city != null
  return (
    <PolicyLine
      name={t('policy.page.line.hotel')}
      lead={t('policy.page.line.upTo')}
      figure={amount !== null && <AmountFigure amount={amount} currency={currency} />}
      per={
        about
          ? t('policy.page.line.nightAbout', { amount: writeAbout(about.amount, about.currency, locale) })
          : t('policy.page.line.night')
      }
    >
      {(amount === null || isOfCountry || (by === 'everywhere' && place && hasPlaces) || hotelDays !== null) && (
        <>
          {amount === null && <p className={styles.note}>{t('policy.page.slip.noAmount')}</p>}
          {isOfCountry && <p className={styles.note}>{t('policy.page.slip.ofCountry', { city, country })}</p>}
          {by === 'everywhere' && place && hasPlaces && (
            <p className={styles.note}>{t('policy.page.slip.notListed', { city })}</p>
          )}
          {hotelDays !== null && <p className={styles.note}>{t('policy.page.line.bookHotel', { count: hotelDays })}</p>}
        </>
      )}
    </PolicyLine>
  )
}

type FlightLineProps = {
  flight: Trip['flights'][number]
  /** Both kinds of flight are on the slip, because nobody knows how far it is. */
  isEither: boolean
  words: Words
  departure: string | null
  onDeparture: (day: string | null) => void
}

function FlightLine({ flight, isEither, words, departure, onDeparture }: FlightLineProps) {
  const { t } = useTranslation()
  const { length, days, travelClass } = flight
  return (
    <PolicyLine
      name={t(`policy.page.line.${isEither ? length : 'flight'}`)}
      detail={travelClass && words.travelClass(travelClass)}
      lead={t('policy.page.line.book')}
      figure={days !== null && <DaysFigure days={days} />}
      per={t('policy.page.line.before')}
    >
      {length === 'long' && !isEither && days !== null && (
        <BookBy days={days} words={words} departure={departure} onDeparture={onDeparture} />
      )}
    </PolicyLine>
  )
}

/** A year of more than four figures is one that is being typed. */
const IS_DAY = /^\d{4}-\d{2}-\d{2}$/

type BookByProps = Pick<FlightLineProps, 'words' | 'departure' | 'onDeparture'> & { days: number }

function BookBy({ days, words, departure, onDeparture }: BookByProps) {
  const { t } = useTranslation()
  const today = useCompanyToday()
  const isAhead = departure !== null && IS_DAY.test(departure) && departure >= today
  const last = isAhead ? lastDayToBook(departure, days) : null
  return (
    <>
      <DateField
        label={t('policy.page.slip.leave')}
        className={styles.leave}
        min={today}
        max="9999-12-31"
        value={departure}
        onChange={onDeparture}
      />
      <div role="status">
        {last !== null && (
          <p className={styles.bookBy}>
            {last >= today ? (
              <>
                {t('policy.page.slip.bookBy')} <strong>{words.day(last)}</strong>
              </>
            ) : (
              <>
                <strong>{t('policy.page.slip.bookToday')}</strong>{' '}
                {t('policy.page.slip.passed', { count: days, day: words.day(last) })}
              </>
            )}
          </p>
        )}
      </div>
    </>
  )
}

function Meals({ meals, currency }: { meals: NonNullable<Trip['meals']>; currency: string }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { day } = meals
  const single = (['breakfast', 'lunch', 'dinner'] as const).flatMap((meal) => {
    const found = meals[meal]
    return found ? [{ meal, ...limitParts(found.amount, currency, locale) }] : []
  })
  if (day === null && single.length === 0) return null
  return (
    <PolicyLine
      name={t('policy.page.line.meals')}
      // Without an amount for the day, the currency stands nowhere else.
      detail={day === null && t('policy.page.meals.forOne', { currency })}
      lead={t('policy.page.line.upTo')}
      figure={day && <AmountFigure amount={day.amount} currency={currency} />}
      per={t('policy.page.line.day')}
    >
      {single.length > 0 && (
        <ul className={styles.meals}>
          {single.map(({ meal, figures }) => (
            <li key={meal}>
              {t(`policy.page.line.${meal}`)} <strong>{figures}</strong>
            </li>
          ))}
        </ul>
      )}
    </PolicyLine>
  )
}
