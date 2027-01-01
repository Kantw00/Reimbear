import { amountFor, classFor, type FlightLength, isInEurope, limitFor } from '@reimbear/core'
import { type ReactNode, useContext } from 'react'
import { useCompany } from '../../../api/company.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import { CompanyCountry } from '../../../i18n/locale.ts'
import styles from './Always.module.css'
import { MealTable } from './MealTable.tsx'
import { AmountFigure, DaysFigure, PolicyLine } from './PolicyLine.tsx'
import { type Level, type PolicySheet, policyOf } from './policyRoutes.ts'
import { useWords } from './useWords.ts'

/** The part of the policy that needs no search. What is off is not there. */
export function Always({ sheet }: { sheet: PolicySheet }) {
  const { t } = useTranslation()
  const company = useCompany().current?.name ?? ''
  const words = useWords(sheet)
  const { rules, changedOn } = sheet
  return (
    <div className={styles.always}>
      <MealsSection sheet={sheet} />
      <TravelSection sheet={sheet} />
      <OthersSection sheet={sheet} />
      <EverySection sheet={sheet} />
      {rules.neverPaid.length > 0 && (
        <Section title={t('policy.page.never')}>
          <ul className={styles.never}>
            {rules.neverPaid.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
        </Section>
      )}
      {rules.words !== null && (
        <Section title={t('policy.page.words', { company })}>
          <blockquote className={styles.advice}>{rules.words}</blockquote>
        </Section>
      )}
      {changedOn !== null && (
        <p className={styles.changed}>{t('policy.page.changed', { day: words.day(changedOn) })}</p>
      )}
    </div>
  )
}

type Part = { sheet: PolicySheet }

function MealsSection({ sheet }: Part) {
  const { t } = useTranslation()
  const words = useWords(sheet)
  const { currency, rules, team, ask } = sheet
  const { meals, guests } = rules
  const withGuests = guests.level && amountFor(policyOf(sheet), 'guests', { country: null, city: null, cityId: null })
  if (meals.level === null && !withGuests) return null
  const isSame = meals.level === guests.level
  return (
    <Section
      title={t('policy.page.meals.title')}
      text={
        meals.level && (
          <>
            {t('policy.page.meals.forOne', { currency })} {t(`policy.page.limit.${meals.level}`)}{' '}
            {meals.level === 'block' && words.ask(ask)}
          </>
        )
      }
    >
      {meals.level !== null && <MealTable sheet={sheet} />}
      {withGuests && guests.level !== null && (
        <dl>
          <PolicyLine
            name={t('policy.page.meals.guests')}
            detail={withGuests.isOfTeam && team?.name}
            lead={t('policy.page.line.upTo')}
            figure={<AmountFigure amount={withGuests.amount} currency={currency} />}
            per={t('policy.page.meals.atTable')}
          >
            <p className={styles.more}>
              {t('policy.page.meals.names')} {!isSame && t(`policy.page.limit.${guests.level}`)}{' '}
              {!isSame && guests.level === 'block' && words.ask(ask)}
            </p>
          </PolicyLine>
        </dl>
      )}
    </Section>
  )
}

function TravelSection({ sheet }: Part) {
  const { t } = useTranslation()
  const words = useWords(sheet)
  const country = useContext(CompanyCountry)
  const { rules, team, from } = sheet
  const { hotelBooking, train, longFlightFromKm } = rules
  const policy = policyOf(sheet)
  const distance = words.distance(longFlightFromKm)
  // Only a flight that also begins in Europe is one within it.
  const isEuropean = isInEurope(rules.city?.country ?? country ?? '')

  const flights = (['short', 'long'] as const).flatMap((length) => {
    const { level, days } = policy[`${length}Flight`]
    const found = classFor(policy, length)
    return level === null || (days === null && found === null) ? [] : [{ length, level, days, found }]
  })
  const hotelDays = hotelBooking.level === null ? null : hotelBooking.days
  const trainClass = train.level === null ? null : train.travelClass
  if (flights.length === 0 && hotelDays === null && trainClass === null) return null

  function when(length: FlightLength): string {
    if (length === 'short') return t(`policy.page.travel.${isEuropean ? 'upToAndEurope' : 'upTo'}`, { distance })
    if (from === null) return t('policy.page.travel.moreThan', { distance })
    return t('policy.page.travel.moreThanFrom', { distance, city: from })
  }
  return (
    <Section
      title={t(`policy.page.travel.${hotelDays === null ? 'title' : 'titleWithHotels'}`)}
      text={flights.some(({ days }) => days !== null) && t('policy.page.travel.text')}
    >
      <dl>
        {flights.map(({ length, level, days, found }) => {
          const what = found && words.travelClass(found.travelClass)
          return (
            <PolicyLine
              key={length}
              name={t(`policy.page.line.${length}`)}
              detail={what && found.isOfTeam ? t('policy.page.forTeam', { what, team: team?.name }) : what}
              lead={t('policy.page.line.book')}
              figure={days !== null && <DaysFigure days={days} />}
              per={t('policy.page.line.before')}
            >
              <p className={styles.more}>
                {when(length)}
                {level === 'warn' && days !== null && `. ${t('policy.page.travel.asked')}`}
              </p>
            </PolicyLine>
          )
        })}
        {trainClass !== null && (
          <PolicyLine
            name={t('policy.page.line.train')}
            figure={<strong className={styles.word}>{words.trainClass(trainClass)}</strong>}
          />
        )}
        {hotelDays !== null && (
          <PolicyLine
            name={t('policy.page.line.hotel')}
            lead={t('policy.page.line.book')}
            figure={<DaysFigure days={hotelDays} />}
            per={t('policy.page.line.beforeNight')}
          />
        )}
      </dl>
    </Section>
  )
}

/**
 * What the sentence above a section can say. `all`: every line asks why. `most`: a line that does something else says so
 * itself. `none`: no line asks.
 */
function askedIn(levels: readonly Level[]): 'all' | 'most' | 'none' {
  if (levels.every((level) => level === 'warn')) return 'all'
  return levels.includes('warn') ? 'most' : 'none'
}

function OthersSection({ sheet }: Part) {
  const { t } = useTranslation()
  const words = useWords(sheet)
  const { categories, currency, team, ask } = sheet
  const policy = policyOf(sheet)
  const limits = policy.limits.flatMap((limit) => {
    const name = categories.find(({ id }) => id === limit.category)?.name
    return name === undefined || limit.level === null ? [] : [{ ...limit, name, level: limit.level }]
  })
  if (limits.length === 0) return null
  const asked = askedIn(limits.map(({ level }) => level))
  return (
    <Section
      title={t('policy.page.others.title')}
      text={asked !== 'none' && t(`policy.page.${asked === 'all' ? 'limit.warn' : 'others.unless'}`)}
    >
      <dl>
        {limits.map((limit) => {
          const { category, unit, name, level } = limit
          const { amount, isOfTeam } = limitFor(policy, limit)
          return (
            <PolicyLine
              key={`${category} ${unit}`}
              name={name}
              detail={isOfTeam && team?.name}
              lead={t('policy.page.line.upTo')}
              figure={<AmountFigure amount={amount} currency={currency} />}
              per={t(`policy.page.others.per.${unit}`)}
            >
              {level !== 'warn' && (
                <p className={styles.more}>
                  {t(`policy.page.limit.${level}`)} {level === 'block' && words.ask(ask)}
                </p>
              )}
            </PolicyLine>
          )
        })}
      </dl>
    </Section>
  )
}

function EverySection({ sheet }: Part) {
  const { t } = useTranslation()
  const words = useWords(sheet)
  const { rules, currency, ask } = sheet
  const receipt = rules.receipt.level === null ? null : { level: rules.receipt.level, above: rules.receipt.above ?? 0 }
  const { level: late, days } = rules.delay
  const delay = late === null || days === null ? null : { level: late, days }
  if (receipt === null && delay === null) return null
  const isSame = receipt?.level === 'warn' && delay?.level === 'warn'
  const note = (what: 'noReceipt' | 'late', level: Level) =>
    !isSame && (
      <p className={styles.more}>
        {t(`policy.page.every.${what}.${level}`)} {level === 'block' && words.ask(ask)}
      </p>
    )
  return (
    <Section title={t('policy.page.every.title')} text={isSame && t('policy.page.every.text')}>
      <dl>
        {receipt && (
          <PolicyLine
            name={t('policy.page.every.receipt')}
            lead={receipt.above === 0 ? undefined : t('policy.page.every.above')}
            figure={
              receipt.above === 0 ? (
                <strong className={styles.word}>{t('policy.page.every.always')}</strong>
              ) : (
                <AmountFigure amount={receipt.above} currency={currency} />
              )
            }
          >
            {note('noReceipt', receipt.level)}
          </PolicyLine>
        )}
        {delay && (
          <PolicyLine
            name={t('policy.page.every.send')}
            lead={t('policy.page.every.within')}
            figure={<DaysFigure days={delay.days} unit={t('policy.page.every.days', { count: delay.days })} />}
          >
            {note('late', delay.level)}
          </PolicyLine>
        )}
      </dl>
    </Section>
  )
}

function Section({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <header>
        <h2>{title}</h2>
        {text && <p>{text}</p>}
      </header>
      <div className={styles.content}>{children}</div>
    </section>
  )
}
