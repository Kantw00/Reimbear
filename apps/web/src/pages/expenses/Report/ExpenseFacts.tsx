import { formatNumber, formatPriceIn } from '@reimbear/core'
import type { ReactNode } from 'react'
import { Badge } from '../../../components/index.ts'
import { useFactWords } from '../../../expenses/policy/useFactWords.ts'
import { writeRateDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { handFields, readAmount, readTaxes } from './changedFields.ts'
import styles from './ExpenseFacts.module.css'
import type { ReportExpense } from './reportData.ts'
import { useWords } from './words.ts'

/** The names of the categories and projects of the company, by id. */
export type Names = ReadonlyMap<string, string>

type ExpenseFactsProps = {
  expense: Omit<ReportExpense, 'comments'>
  names: Names
  /** The currency of the company. */
  currency: string
  /** Whether its reader is the one who spent it. */
  isOwn?: boolean
}

type Fact = {
  name: string
  value: ReactNode
  /** The fields of the reading that this one holds. */
  fields?: readonly string[]
  /** What accounting changed there, with what it was before. */
  corrected?: (Pick<NonNullable<Corrected['categoryId']>, 'by' | 'at'> & { before: string | null }) | undefined
}
type Corrected = NonNullable<ReportExpense['corrected']>

/**
 * What an expense says, one line for each thing. A field that a person changed or typed is marked as such, for whoever
 * approves it, with what was read on the receipt below it.
 */
export function ExpenseFacts({ expense, names, currency: companyCurrency, isOwn = false }: ExpenseFactsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const words = useWords()
  const inPolicy = useFactWords()
  const hand = handFields(expense)
  const { currency, amount, trip, lines, taxes, tip, rate, rateSource, rateDay } = expense

  /** An amount that was read is in the currency that was read, which can be the field that was changed or typed. */
  const handCurrency = hand.get('currency')
  const readCurrency = handCurrency ? handCurrency.read : currency
  const taxList = (list: readonly { label?: string; rate: number | null; amount: string }[]) =>
    list.length === 0
      ? t('reports.facts.none')
      : words.list(
          list.map(({ label, rate, amount }) => {
            const named = label === undefined ? amount : `${label} ${amount}`
            return rate === null ? named : t('reports.facts.tax', { amount: named, rate: words.percent(rate) })
          }),
        )
  const paid = (value: number) => (currency === null ? String(value) : words.money(value, currency))

  function writeRead(field: string, read: string): string {
    if (field === 'spentOn') return words.dayOf(read)
    if (field === 'country') return words.country(read)
    if (field === 'amount') return readAmount(read, readCurrency, locale)
    if (field !== 'taxes') return inPolicy.write(field, read) ?? read
    return taxList(readTaxes(read).map((tax) => ({ ...tax, amount: readAmount(tax.amount, readCurrency, locale) })))
  }

  function rateText(): string | null {
    if (rate === null || currency === null || rateSource === null || rateSource === 'same') return null
    const day =
      rateDay === null ? '' : writeRateDay({ source: rateSource, day: rateDay }, locale, { year: 'unless-this-one' })
    const price = (value: string, of: string) => formatPriceIn(value, of, locale, { least: 0, most: 10 })
    return t('reports.facts.rateOf', {
      from: price('1', currency),
      to: price(rate, companyCurrency),
      source: t(`reports.facts.sources.${rateSource}`, { day }),
    })
  }

  const vatOf = (list: readonly { vatRate: number; vat: number }[]) =>
    taxList(list.map(({ vatRate, vat }) => ({ rate: vatRate, amount: paid(vat) })))
  const { categoryId, projectId, lines: ofVat } = expense.corrected ?? {}
  const nameBefore = (change: Corrected['categoryId']) =>
    change && { ...change, before: change.from === null ? null : (names.get(change.from) ?? null) }

  const isAbroad = taxes.length > 0 || lines.every(({ vatRate }) => vatRate === 0)
  const taxValue = isAbroad ? taxList(taxes.map((tax) => ({ ...tax, amount: paid(tax.amount) }))) : vatOf(lines)

  const isPurchase = trip === null
  // Whether it was a flight or a train is only said where that is not what was read.
  const by = hand.has('travelsBy') && expense.travelsBy
  const way = [expense.fromCity, expense.toCity].filter(Boolean).join(' – ')
  const facts: (Fact | null)[] = [
    isPurchase ? { name: t('reports.facts.merchant'), value: expense.merchant, fields: ['merchant'] } : null,
    isPurchase
      ? {
          name: t('reports.facts.latin'),
          value: expense.merchantLatin === expense.merchant ? null : expense.merchantLatin,
          fields: ['merchantLatin'],
        }
      : null,
    trip && { name: t('reports.facts.way'), value: `${trip.from} – ${trip.to}` },
    trip && { name: t('reports.facts.distance'), value: words.distance(trip), fields: ['distance'] },
    { name: t('reports.facts.date'), value: expense.spentOn && words.dayOf(expense.spentOn), fields: ['spentOn'] },
    {
      name: t('reports.facts.category'),
      value: expense.categoryId && names.get(expense.categoryId),
      corrected: nameBefore(categoryId),
    },
    {
      name: t('reports.facts.project'),
      value: expense.projectId && names.get(expense.projectId),
      corrected: nameBefore(projectId),
    },
    isPurchase
      ? {
          name: t('reports.facts.country'),
          value: expense.country && words.country(expense.country),
          fields: ['country'],
        }
      : null,
    { name: t('reports.facts.city'), value: expense.city, fields: ['city'] },
    {
      name: t('reports.facts.nights'),
      value: expense.nights !== null && formatNumber(expense.nights, locale),
      fields: ['nights'],
    },
    { name: t('reports.facts.meal'), value: expense.meal && t(`policy.sum.parts.${expense.meal}`), fields: ['meal'] },
    {
      name: t('reports.facts.journey'),
      value: [by && inPolicy.write('travelsBy', by), way].filter(Boolean).join(': '),
      fields: ['travelsBy', 'fromCity', 'toCity'],
    },
    {
      name: t('reports.facts.booked'),
      // One rule asks for it. Where that only informs, nobody else is told of it.
      value: (isOwn || expense.policy?.booking) && expense.bookedOn && words.dayOf(expense.bookedOn),
      fields: ['bookedOn'],
    },
    {
      name: t('reports.facts.departure'),
      value: expense.departsOn && words.dayOf(expense.departsOn),
      fields: ['departsOn'],
    },
    isPurchase
      ? { name: t('reports.facts.paid'), value: amount !== null && paid(amount), fields: ['amount', 'currency'] }
      : null,
    { name: t('reports.facts.rate'), value: rateText() },
    lines.length > 0
      ? {
          name: t(isAbroad ? 'reports.facts.taxes' : 'reports.facts.vat'),
          value: taxValue,
          fields: ['taxes'],
          corrected: ofVat && { ...ofVat, before: vatOf(ofVat.from) },
        }
      : null,
    { name: t('reports.facts.tip'), value: tip !== null && tip > 0 && paid(tip) },
    { name: t('reports.facts.attendees'), value: words.list(expense.attendees) },
    { name: t('reports.facts.note'), value: expense.note },
  ]

  return (
    <dl className={styles.facts}>
      {facts.map((fact) => {
        const marks = (fact?.fields ?? []).flatMap((field) => {
          const mark = hand.get(field)
          return mark ? [{ field, ...mark }] : []
        })
        const emptied = marks.find(({ sent }) => sent === '')
        // What accounting took away is said too, and a fact that the person took out.
        if (!fact || !(fact.value || fact.corrected || emptied)) return null
        const { corrected } = fact
        const kinds = [...new Set(marks.map(({ kind }) => kind))]
        const isChanged = marks.filter(({ kind }) => kind === 'differs-from-reading')
        // An amount says its currency.
        const changed = isChanged.filter(({ field }) => field !== 'currency' || isChanged.length === 1)
        const measured = marks.find(({ kind }) => kind === 'distance-changed')?.read
        return (
          <div key={fact.name}>
            <dt>{fact.name}</dt>
            <dd>
              <span className={styles.value}>
                {fact.value || (emptied && inPolicy.write(emptied.field, '')) || t('reports.facts.none')}
                {kinds.map((kind) => (
                  <Badge key={kind} tone="warning" className={styles.mark}>
                    {t(`reports.flags.${kind}`)}
                  </Badge>
                ))}
              </span>
              {changed.map(({ field, read }) => (
                <small key={field}>{t('reports.facts.wasRead', { value: writeRead(field, read ?? '') })}</small>
              ))}
              {expense.trip && measured && (
                <small>{t('reports.facts.measured', { value: words.distance(expense.trip, Number(measured)) })}</small>
              )}
              {corrected && (
                <small>
                  {t('reports.facts.corrected', {
                    name: corrected.by.name,
                    day: words.dayOf(corrected.at),
                    value: corrected.before ?? t('reports.facts.none'),
                  })}
                </small>
              )}
              {kinds.includes('typed-by-hand') && <small>{t('reports.facts.notRead')}</small>}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
