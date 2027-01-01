import { formatDistance, formatNumber, unitOf } from '@reimbear/core'
import type { ReactNode, Ref } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'
import { Alert, Badge, Skeleton } from '../../../components/index.ts'
import { Findings, fitted, ReceiptView } from '../../../expenses/index.ts'
import { isOfPolicy } from '../../../expenses/policy/answer.ts'
import { useFactWords } from '../../../expenses/policy/useFactWords.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Approvals.module.css'
import { useFlagWord } from './Flags.tsx'
import { isOnSlip, PolicyOf } from './PolicyOf.tsx'
import type { ChangedField, SentExpense, SentFinding } from './reports.ts'
import { nameOf, useWriting } from './writing.ts'

/** What the company calls its categories and projects, or null while that is not known. */
export type Names = {
  category: (id: string | null) => string | null
  project: (id: string | null) => string | null
  /** Whether the company asks who took part in what is of this category. */
  needsAttendees: (id: string | null) => boolean
}

type ExpenseDetailProps = {
  /** Goes on what was sent and what was found, which has to be seen before a decision. */
  found: Ref<HTMLDivElement>
  expense: SentExpense
  /** The currency of the company. */
  currency: string
  names: Names
  /** The name of whoever spent it. */
  owner: string
  /** Whether it was sent on its own, and not in a report. */
  isAlone: boolean
  /** Sends all of it back to its owner with a question, or null where the person cannot. */
  onQuestion: ((text: string) => Promise<void>) | null
  /** Its comments. */
  children: ReactNode
}

/**
 * An expense beside its receipt: what was sent, what was found, and what was said about it. Where there is no room
 * beside the receipt, what was found comes before it.
 */
export function ExpenseDetail(props: ExpenseDetailProps) {
  const { found, expense, currency, names, owner, isAlone, onQuestion, children } = props
  const { t } = useTranslation()
  const { money } = useWriting()
  const name = nameOf(expense)
  const { amount, companyAmount } = expense
  // What the policy found stands on its slip.
  const findings = expense.findings.filter((finding) => !isOnSlip(expense, finding))
  return (
    <section aria-labelledby="expense" className={styles.detail}>
      <div ref={found} className={styles.found}>
        {/* One that was sent on its own gives the page its title already. */}
        <h2 id="expense" className={isAlone ? styles.unseen : undefined}>
          {name}
        </h2>
        {companyAmount !== null && (
          <p className={styles.sum} style={fitted(money(companyAmount, currency))}>
            {money(companyAmount, currency)}
          </p>
        )}
        {amount !== null && expense.currency !== null && expense.currency !== currency && (
          <Paid expense={expense} amount={amount} currency={expense.currency} companyCurrency={currency} />
        )}
        <PolicyOf expense={expense} currency={currency} owner={owner} isAlone={isAlone} onQuestion={onQuestion} />
        <Findings findings={findings} />
        {findings.map((finding) => (
          <RuleOf key={`${finding.kind} ${finding.otherExpenseId}`} finding={finding} />
        ))}
        <Fields expense={expense} names={names} asRead={false} />
      </div>
      <div className={styles.receipt}>
        <Receipt expense={expense} />
      </div>
      <div className={styles.facts}>
        <Fields expense={expense} names={names} asRead />
        <section className={styles.said} aria-label={t('approvals.comments.of', { name })}>
          <h3>{t('approvals.comments.title')}</h3>
          {children}
        </section>
      </div>
    </section>
  )
}

/** The pages of a receipt are made in a moment after it was sent. */
const UNTIL_READY = 2000

function Receipt({ expense: { receiptId, trip } }: { expense: SentExpense }) {
  const { t } = useTranslation()
  const errorText = useErrorText('receipt')
  const { data, code, reload } = useApi(
    async () =>
      receiptId === null ? { data: null } : api.GET('/api/receipts/{id}', { params: { path: { id: receiptId } } }),
    [receiptId],
  )
  usePolling(reload, data?.preview.state === 'pending' ? UNTIL_READY : null)
  if (receiptId === null) {
    return (
      <p className={styles.noReceipt}>{t(trip ? 'approvals.expense.tripReceipt' : 'approvals.expense.noReceipt')}</p>
    )
  }
  if (data !== null) return <ReceiptView receipt={data} />
  if (code !== null) return <Alert kind="danger">{errorText(code)}</Alert>
  return <Skeleton shape="block" height="24rem" />
}

type PaidProps = { expense: SentExpense; amount: number; currency: string; companyCurrency: string }

/** What was paid in another currency, and what turned it into that of the company. */
function Paid({ expense, amount, currency, companyCurrency }: PaidProps) {
  const { t } = useTranslation()
  const { money, rateDay: writeRateDay, exchange } = useWriting()
  const { rate, rateSource, rateDay } = expense
  // A card says what it charged, and no rate.
  const isKnown = rateSource !== null && rateSource !== 'same' && (rate !== null || rateSource === 'card')
  const source = isKnown ? rateSource : 'plain'
  return (
    <p>
      {t(`approvals.expense.paid.${source}`, {
        amount: money(amount, currency),
        rate: rate === null ? '' : exchange(rate, companyCurrency),
        day: rateDay === null ? '' : writeRateDay(rateSource, rateDay),
      })}
    </p>
  )
}

/** The rule as it was when the expense was sent, in figures. */
function RuleOf({ finding: { rule } }: { finding: SentFinding }) {
  const { t } = useTranslation()
  const { money } = useWriting()
  // What the policy found says its figures itself.
  if (rule === null || isOfPolicy(rule.kind)) return null
  const { max, above, currency, days } = rule
  return (
    <p className={styles.quiet}>
      {max !== undefined && currency && t('approvals.expense.rules.limit', { amount: money(max, currency) })}
      {above !== undefined && currency && t('approvals.expense.rules.above', { amount: money(above, currency) })}
      {days !== undefined && t('approvals.expense.rules.days', { count: days })}
    </p>
  )
}

type FieldName =
  | 'merchant'
  | 'spentOn'
  | 'country'
  | 'city'
  | 'nights'
  | 'meal'
  | 'journey'
  | 'booked'
  | 'departure'
  | 'amount'
  | 'tip'
  | 'taxes'
  | 'category'
  | 'project'
  | 'attendees'
  | 'distance'
  | 'note'

/** Some names of the reading have no line of their own: they stand with the field that shows them. */
const LINE_OF: Readonly<Record<string, FieldName>> = {
  ...{ currency: 'amount', merchantLatin: 'merchant', bookedOn: 'booked', departsOn: 'departure' },
  ...{ travelsBy: 'journey', fromCity: 'journey', toCity: 'journey' },
}

/** The field that shows what the reading says of another. */
const lineOf = ({ field }: ChangedField) => LINE_OF[field] ?? field

type FieldsProps = {
  expense: SentExpense
  names: Names
  /** The fields that were simply read, or those that were not. */
  asRead: boolean
}

/** What was sent. Beside a field that was not simply read stands so, with what was read. */
function Fields({ expense, names, asRead }: FieldsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { money, day, country, percent, tax } = useWriting()
  const { amount, currency, tip, taxes, lines, trip, attendees, findings } = expense
  const inMoney = (value: number) => (currency === null ? String(value) : money(value, currency))
  const printed =
    taxes.length > 0
      ? taxes.map((one) =>
          [one.label, tax(one.rate === null ? null : percent(one.rate), inMoney(one.amount))].join(' '),
        )
      : lines.filter(({ vat }) => vat > 0).map(({ vatRate, vat }) => tax(percent(vatRate), inMoney(vat)))

  const isVat = taxes.length === 0 && printed.length > 0
  const facts = useFactWords()
  const fields = findings.flatMap(({ detail }) => detail?.fields ?? [])
  // Whether it was a flight or a train is only said where that is not what was read.
  const by = fields.some(({ field }) => field === 'travelsBy') && expense.travelsBy
  const way = [expense.fromCity, expense.toCity].filter(Boolean).join(' – ')
  const shown: [FieldName, string | null][] = [
    ['merchant', trip ? null : nameOf(expense)],
    ['spentOn', expense.spentOn && day(expense.spentOn)],
    ['country', expense.country && country(expense.country)],
    ['city', expense.city],
    ['nights', expense.nights === null ? null : formatNumber(expense.nights, locale)],
    ['meal', expense.meal && t(`policy.sum.parts.${expense.meal}`)],
    ['journey', [by && facts.write('travelsBy', by), way].filter(Boolean).join(': ')],
    // The day is asked for by one rule. Where that only informs, nobody else is told of it.
    ['booked', expense.policy?.booking && expense.bookedOn ? day(expense.bookedOn) : null],
    ['departure', expense.departsOn && day(expense.departsOn)],
    ['distance', trip && formatDistance(trip, unitOf(trip), locale)],
    ['amount', trip || amount === null ? null : inMoney(amount)],
    ['tip', tip ? inMoney(tip) : null],
    ['taxes', trip ? null : printed.join(', ') || t('approvals.expense.none')],
    ['category', names.category(expense.categoryId)],
    ['project', names.project(expense.projectId)],
    // Left out, nobody would know that the question was not answered.
    [
      'attendees',
      attendees.join(', ') || (names.needsAttendees(expense.categoryId) ? t('approvals.expense.nobodyElse') : null),
    ],
    ['note', expense.note],
  ]
  const changed = new Set<string>(fields.map(lineOf))
  // A fact that the person took out has a line too: otherwise nobody would hear of it.
  const emptied = new Map(fields.flatMap((one) => (one.sent === '' ? [[lineOf(one), facts.write(one.field, '')]] : [])))
  const here = shown
    .map(([name, value]) => [name, value || emptied.get(name)] as const)
    .filter(([name, value]) => value && changed.has(name) !== asRead)
  const notRead = findings.some(({ kind, detail }) => kind === 'typed-by-hand' && detail === undefined)
  return (
    <>
      {notRead && !asRead && <p className={styles.quiet}>{t('approvals.expense.notRead')}</p>}
      {here.length > 0 && (
        <dl className={styles.fields}>
          {here.map(([name, value]) => (
            <div key={name}>
              <dt>{name === 'taxes' && isVat ? t('reports.facts.vat') : t(`approvals.expense.fields.${name}`)}</dt>
              <dd>
                {value}
                <NotAsRead field={name} expense={expense} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

/** Below a field: that it was changed, confirmed or typed by hand, and what was read there or measured. */
function NotAsRead({ field, expense: { findings, currency, trip } }: { field: FieldName; expense: SentExpense }) {
  const { t } = useTranslation()
  const { read } = useWriting()
  const facts = useFactWords()
  const wordOf = useFlagWord()
  const all = findings.flatMap(({ kind, detail }) => (detail?.fields ?? []).map((one) => ({ kind, one })))
  const readCurrency = all.find(({ one }) => one.field === 'currency')?.one.read ?? currency
  const here = all.filter(({ one }) => lineOf(one) === field)
  // An amount is read with its currency: one line says both.
  const isSaid = ({ field }: ChangedField) => field === 'currency' && here.some(({ one }) => one.field === 'amount')
  return here
    .filter(({ one }) => !isSaid(one))
    .map(({ kind, one }) => {
      const value =
        (one.read && facts.write(one.field, one.read)) ?? read(one, readCurrency, trip ? unitOf(trip) : 'km')
      return (
        <span key={`${kind} ${one.field}`} className={styles.notAsRead}>
          <Badge tone="warning" className={styles.flag}>
            {wordOf(kind)}
          </Badge>{' '}
          <small>
            {value === null
              ? t('approvals.expense.nothingRead')
              : t(`approvals.expense.${kind === 'distance-changed' ? 'measured' : 'read'}`, { value })}
          </small>
        </span>
      )
    })
}
