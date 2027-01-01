import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { Trans } from 'react-i18next'
import { VisuallyHidden } from '../../../components/index.ts'
import { type AmountAnswer, aboveIn, type Limit } from '../../../expenses/policy/answer.ts'
import { PolicyNote } from '../../../expenses/policy/PolicyNote.tsx'
import { SumSlip } from '../../../expenses/policy/SumSlip.tsx'
import { type PolicyWords, usePolicyWords } from '../../../expenses/policy/usePolicyWords.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Expense, Form } from './form.ts'
import page from './NewExpense.module.css'
import styles from './PolicyAnswer.module.css'
import { WhoCanHelp } from './WhoCanHelp.tsx'

type PolicyAnswerProps = {
  form: Form
  /** The expense as the server has it, with what the policy says of it. */
  expense: Expense
  currency: string
  /** It came out while the person was typing, and is announced. */
  isNew: boolean
  /** Where the reason is written, or when it will be asked for. */
  reason: ReactNode
}

/** What the policy says of the amount, right under it: the limit before it is passed, and the sum when it is. */
export function PolicyAnswer({ form, expense, currency, isNew, reason }: PolicyAnswerProps) {
  const { t } = useTranslation()
  const words = usePolicyWords({ currency })
  const { policy, ask } = expense
  const amounts = policy?.amounts ?? []
  const question = questionOf(amounts, form, expense, t)
  const slips = aboveIn(policy).filter(({ level }) => level !== 'inform')
  const [first] = slips
  const said =
    question ??
    (first && t(`policy.form.said.${first.level === 'block' ? 'stops' : 'why'}`, { above: words.above(first) }))
  const lines = amounts.flatMap((answer) => {
    const line = lineOf(answer)
    return line === null ? [] : [{ ...line, key: `${answer.rule} ${line.limit.unit}` }]
  })
  if (question === null && lines.length === 0 && slips.length === 0) return null
  return (
    <div className={`${page.wide} ${styles.answer}`} data-field="policy">
      {(question !== null || lines.length > 0) && (
        <div className={styles.lines}>
          {question !== null && <PolicyNote>{question}</PolicyNote>}
          {lines.map(({ key, ...line }) => (
            <PolicyNote key={key}>
              <Says {...line} city={expense.city} words={words} t={t} />
            </PolicyNote>
          ))}
        </div>
      )}
      {slips.map((above, index) => (
        <SumSlip
          key={`${above.rule} ${above.limit.unit}`}
          above={above}
          expense={expense}
          currency={currency}
          heading="h2"
          isNew={isNew}
        >
          {index === 0 && (above.level === 'block' ? <WhoCanHelp by="limit" ask={ask} /> : reason)}
        </SumSlip>
      ))}
      <VisuallyHidden>
        <span role="status">{isNew && said}</span>
      </VisuallyHidden>
    </div>
  )
}

/** The fact without which there is no limit. It is asked for until it is there, and nothing is held against anybody. */
function questionOf(amounts: readonly AmountAnswer[], form: Form, expense: Expense, t: TFunction): string | null {
  const isOpen = {
    // Of a city that is named, the country has to be known before anything can be said.
    city: form.city.trim() === '' || (form.country !== null && form.city === expense.city),
    nights: form.nights === null,
    meal: form.meal === null,
    people: form.attendees.length === 0,
  }
  const fact = amounts.flatMap(({ missing }) => missing).find((one) => isOpen[one])
  if (fact === undefined) return null
  return fact === 'city' && form.city.trim() !== ''
    ? t('policy.form.ask.cityElsewhere', { city: form.city })
    : t(`policy.form.ask.${fact}`)
}

type Line = { rule: AmountAnswer['rule']; limit: Limit; excess: number | null }

/** The limit that one line says, unless a slip says it: that of the meal, also when the whole day is above its own. */
function lineOf({ rule, level, allowed, above }: AmountAnswer): Line | null {
  const exceeded = above && allowed.find(({ unit }) => unit === above.unit)
  if (above && exceeded && level === 'inform') return { rule, limit: exceeded, excess: above.excess }
  const limit = allowed.find(({ unit }) => unit === 'meal') ?? allowed[0]
  return limit === undefined || limit === exceeded ? null : { rule, limit, excess: null }
}

type SaysProps = Line & { city: string | null; words: PolicyWords; t: TFunction }

/** "The policy says up to CHF 220 a night in Zurich." With what that comes to, for several nights or people. */
function Says({ rule, limit, excess, city, words, t }: SaysProps) {
  const { unit, meal, amount, times, counted, parts = [] } = limit
  const sentence = () => {
    if (unit === 'night') return city === null ? 'night' : 'nightIn'
    if (unit === 'meal') return meal ?? 'expense'
    if (unit === 'person') return rule === 'guests' ? 'guests' : 'person'
    return unit === 'day' && rule === 'meals' ? 'meals' : unit
  }
  const isSum = rule === 'limit' && parts.length > 1
  return (
    <>
      <Trans t={t} i18nKey={`policy.says.${sentence()}`} values={{ amount: words.amount(amount), city }} />
      {times > 1 && (
        <>
          {' '}
          <Trans
            t={t}
            i18nKey={unit === 'night' ? 'policy.says.nights' : 'policy.says.people'}
            values={{ amount: words.amount(limit.limit), nights: times, people: times }}
          />
        </>
      )}
      {(excess !== null || isSum) && (
        <>
          {' '}
          <Trans
            t={t}
            i18nKey={excess === null ? 'policy.says.soFar' : 'policy.says.informed'}
            values={{ amount: words.amount(excess ?? counted) }}
          />
        </>
      )}
    </>
  )
}
