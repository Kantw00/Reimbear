import type { paths } from '@reimbear/api-types'
import { formatAmount, formatNumber, type TimeZone, todayIn } from '@reimbear/core'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { MOST_REPORTS, useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { classNames } from '../../../components/classNames.ts'
import { Alert, Button, Checkbox, EmptyState, Table, useToast } from '../../../components/index.ts'
import { Amount, DateField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import page from '../Exports/page.module.css'
import { TextButton } from '../Exports/TextButton.tsx'
import type { useCreation } from '../Exports/useCreation.ts'
import { DownloadedBefore, earlierFilesOf } from './DownloadedBefore.tsx'
import { isTooMuch, whoFit, withinOnePayment } from './fitting.ts'
import styles from './Payments.module.css'
import { papersFor, SEND, savePayment } from './paymentFiles.ts'

type Ready = paths['/api/payments/ready']['get']['responses'][200]['content']['application/json']
export type ReadyPerson = Ready['people'][number]

export type NewPaymentContent = { executeOn: string; reportIds: string[]; byHand: string[] }

/** What no other way of paying solves. */
const FINAL = ['PAYMENT_NEGATIVE', 'other-currency']

/** A line of the payment: a person with what they get, or one reversal of theirs. */
type Row = { person: ReadyPerson; reversal: ReadyPerson['reports'][number] | null }

/** The last day that the server takes, 60 days ahead. */
function lastDay(today: string): string {
  const day = new Date(today)
  day.setUTCDate(day.getUTCDate() + 60)
  return day.toISOString().slice(0, 10)
}

type NewPaymentProps = {
  ready: Ready
  /** That of the company, which decides what today is. */
  timeZone: TimeZone
  creation: ReturnType<typeof useCreation<NewPaymentContent>>
  /** Asks the lists again, whatever the answer was: it can have been lost on the way. */
  onAnswer: () => Promise<void>
  onSend: () => void
}

/**
 * The people who are owed something, to choose from. What a person gets is always all that one payment can take of it,
 * less what they owe.
 */
export function NewPayment({ ready, timeZone, creation, onAnswer, onSend }: NewPaymentProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('payment')
  const toast = useToast()
  const { currency, companyAccount, hasBankFile } = ready
  const people = useMemo(() => ready.people.map(withinOnePayment), [ready.people])
  const today = todayIn(timeZone, new Date())
  const { kept } = creation
  /** The reports that are ticked, or null for all of them. */
  const [chosen, setChosen] = useState<readonly string[] | null>(kept?.reportIds ?? null)
  const [byHand, setByHand] = useState<readonly string[]>(kept?.byHand ?? [])
  const [executeOn, setExecuteOn] = useState<string | null>(kept && kept.executeOn >= today ? kept.executeOn : today)
  const [refusal, setRefusal] = useState<{ problems: { userId: string | null; code: string }[]; numbers: number[] }>({
    problems: [],
    numbers: [],
  })
  /** The payments whose file never reached the bank, as the accountant says. */
  const [neverSent, setNeverSent] = useState<readonly number[]>([])
  const [busy, setBusy] = useState(false)

  if (people.length === 0) {
    return (
      <EmptyState
        title={t('accounting.payment.ready.none')}
        titleLevel={3}
        action={<Link to={EXPENSE_PATHS.exports}>{t('accounting.payment.ready.exports')}</Link>}
      >
        {t('accounting.payment.ready.noneText')}
      </EmptyState>
    )
  }

  const isByHand = ({ userId }: ReadyPerson) => byHand.includes(userId)
  /** Why the payment cannot take a person as they are to be paid now. */
  const obstaclesOf = (person: ReadyPerson) =>
    isByHand(person) ? person.problems.filter((code) => FINAL.includes(code)) : person.problems
  const payable = people.filter((person) => obstaclesOf(person).length === 0)
  const isChosen = chosen && new Set(chosen)
  const included = whoFit(payable.filter(({ reports }) => !isChosen || reports.some(({ id }) => isChosen.has(id))))
  const isIn = (person: ReadyPerson) => included.includes(person)
  const hasRoomFor = (person: ReadyPerson) => isIn(person) || !isTooMuch([...included, person])
  const isMoreThanOne = isTooMuch(ready.people.filter(({ userId }) => payable.some((one) => one.userId === userId)))
  /** The same, with what the server found when the payment was sent. Ticking the person again sets that aside. */
  function problemsOf(person: ReadyPerson): string[] {
    const found = refusal.problems.filter(({ userId }) => userId === person.userId).map(({ code }) => code)
    return [...new Set([...obstaclesOf(person), ...found])]
  }
  const leftOut = people.filter((person) => problemsOf(person).length > 0)
  const transfers = included.filter((person) => person.total > 0 && !isByHand(person))
  const hasTransfer = transfers.length > 0
  const ways = transfers.map(({ way }) => way)
  const papers = papersFor(ways, hasBankFile)
  /** Nothing leaves an account of the company when everyone is paid another way. */
  const canPay = companyAccount.state === 'confirmed' || (included.length > 0 && !hasTransfer)
  const toTransfer = people.filter((person) => person.total > 0 && !isByHand(person))
  /** What the button is about: a file, unless everyone who is chosen is paid another way. */
  const hasFile = hasTransfer || included.length === 0
  const total = included.reduce((sum, person) => sum + person.total, 0)
  const earlierFiles = earlierFilesOf(included)
  const isEachNeverSent = earlierFiles.every(({ number }) => neverSent.includes(number))
  const rows = people.flatMap((person): Row[] => [
    { person, reversal: null },
    ...person.reports.filter(({ locked }) => locked).map((reversal) => ({ person, reversal })),
  ])
  const reportsOf = (persons: readonly ReadyPerson[]) => persons.flatMap(({ reports }) => reports.map(({ id }) => id))
  const lastPossible = lastDay(today)
  const isDayPossible = executeOn !== null && executeOn >= today && executeOn <= lastPossible

  function choose(person: ReadyPerson, ticked: boolean) {
    const others = people.filter((one) => one !== person && isIn(one))
    setChosen(reportsOf(ticked && hasRoomFor(person) ? [...others, person] : others))
    setRefusal(({ problems, numbers }) => ({
      problems: problems.filter(({ userId }) => userId !== person.userId),
      numbers,
    }))
  }

  function payByHand(person: ReadyPerson, ticked: boolean) {
    setByHand(ticked ? [...byHand, person.userId] : byHand.filter((id) => id !== person.userId))
    // Whoever is ticked here is meant to be paid.
    if (ticked) choose(person, true)
  }

  function payAllByHand() {
    setByHand([...new Set([...byHand, ...toTransfer.map(({ userId }) => userId)])])
    setChosen(null)
  }

  async function send() {
    if (executeOn === null) return
    // In one order, so that the same choice is the same request.
    const content = {
      executeOn,
      reportIds: reportsOf(included).sort(),
      byHand: included
        .filter(isByHand)
        .map(({ userId }) => userId)
        .sort(),
    }
    const needsFile = hasTransfer
    setBusy(true)
    onSend()
    // What comes in meanwhile was not chosen.
    setChosen(content.reportIds)
    let id = ''
    const code = await creation.send(content, async (requestId) => {
      id = requestId
      const { data, error } = await api.POST('/api/payments', { body: { id, ...content } })
      const problems = (error !== undefined && 'problems' in error && error.problems) || []
      const numbers = (error !== undefined && 'numbers' in error && error.numbers) || []
      setRefusal({ problems, numbers })
      const marked = included.filter(({ userId }) => problems.some((problem) => problem.userId === userId))
      if (marked.length > 0) setChosen(reportsOf(included.filter((person) => !marked.includes(person))))
      if (data) {
        const message = t('accounting.payment.prepared.done', { number: data.number })
        toast.show({ kind: 'success', message })
      }
      return { error }
    })
    if (code === null) {
      setChosen(null)
      setByHand([])
      setNeverSent([])
      const refusedFile = needsFile ? await savePayment(id) : null
      // The payment is prepared, and has its own button for the file.
      if (refusedFile !== null) toast.show({ kind: 'danger', message: errorText(refusedFile) })
    }
    await onAnswer()
    setBusy(false)
  }

  return (
    <>
      {ready.problems
        // The line about that account says it already.
        .filter((code) => !['COMPANY_ACCOUNT_MISSING', 'COMPANY_ACCOUNT_HELD'].includes(code))
        .map((code) => (
          <Alert key={code} kind="warning">
            {errorText(code)}
          </Alert>
        ))}
      {isMoreThanOne && (
        <Alert>{t('accounting.payment.ready.tooMany', { reports: formatNumber(MOST_REPORTS, locale) })}</Alert>
      )}
      {companyAccount.state !== 'confirmed' && toTransfer.length > 0 && (
        <div>
          <TextButton onClick={payAllByHand}>{t('accounting.payment.ready.allByHand')}</TextButton>
        </div>
      )}
      <Table
        className={classNames(page.list, styles.people)}
        caption={t('accounting.payment.ready.caption')}
        rows={rows}
        rowKey={({ person, reversal }) => reversal?.id ?? person.userId}
        columns={[
          {
            id: 'name',
            header: t('accounting.payment.ready.name'),
            cell: ({ person, reversal }) =>
              reversal ? (
                <Checkbox
                  className={styles.reversal}
                  // Only a reversal is locked without lowering what the person gets.
                  label={t(`accounting.payment.ready.${reversal.amount < 0 ? 'owedBack' : 'reversal'}`, {
                    title: reversal.title,
                  })}
                  checked={isIn(person)}
                  disabled
                />
              ) : (
                <Checkbox
                  label={person.name}
                  checked={isIn(person)}
                  disabled={obstaclesOf(person).length > 0 || !hasRoomFor(person)}
                  onChange={(event) => choose(person, event.target.checked)}
                />
              ),
            footer: t('accounting.payment.ready.total'),
          },
          {
            id: 'account',
            header: t('accounting.payment.ready.account'),
            cell: ({ person, reversal }) =>
              reversal === null && (
                <PersonAccount person={person} isFromList={hasBankFile && person.way === 'list' && !isByHand(person)} />
              ),
          },
          {
            id: 'for',
            header: t('accounting.payment.ready.for'),
            cell: ({ person, reversal }) =>
              reversal === null &&
              person.reports
                .filter(({ locked }) => !locked)
                .map(({ title }) => title)
                .join(', '),
          },
          {
            id: 'way',
            header: t('accounting.payment.ready.way'),
            cell: ({ person, reversal }) =>
              reversal === null &&
              person.total > 0 && (
                <Checkbox
                  aria-label={`${t('accounting.payment.ready.byHand')}: ${person.name}`}
                  label={t('accounting.payment.ready.byHand')}
                  checked={isByHand(person)}
                  onChange={(event) => payByHand(person, event.target.checked)}
                />
              ),
          },
          {
            id: 'amount',
            header: t('accounting.payment.ready.amount'),
            align: 'end',
            cell: ({ person, reversal }) => <Amount amount={reversal?.amount ?? owedTo(person)} currency={currency} />,
            footer: <Amount amount={total} currency={currency} />,
          },
        ]}
      />
      {rows.some(({ reversal }) => reversal !== null) && (
        <p className={page.muted}>{t('accounting.payment.ready.reversals')}</p>
      )}
      {people
        .filter(({ reversalsNotExported }) => reversalsNotExported.length > 0)
        .map(({ userId, name, reversalsNotExported }) => (
          <Alert key={userId}>
            {t('accounting.payment.ready.notExported', { name, numbers: reversalsNotExported.join(', ') })}
          </Alert>
        ))}
      {leftOut.length > 0 && (
        <div className={styles.leftOut}>
          <h3 id="left-out">{t('accounting.payment.ready.problems')}</h3>
          <ul aria-labelledby="left-out">
            {leftOut.map((person) => {
              const reasons = [...new Set(problemsOf(person).map((code) => errorText(code)))]
              return (
                <li key={person.userId}>
                  <details>
                    <summary>
                      <strong>
                        <span className={styles.leftOutName} title={person.name}>
                          {person.name}
                        </span>
                        , {formatAmount(person.total, currency, locale)}
                      </strong>{' '}
                      <span className={styles.why} title={reasons.join(' ')}>
                        {reasons.join(' ')}
                      </span>
                    </summary>
                    {reasons.map((reason) => (
                      <p key={reason}>{reason}</p>
                    ))}
                  </details>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <DateField
        className={styles.day}
        label={t('accounting.payment.ready.day')}
        hint={t('accounting.payment.ready.dayHint')}
        error={isDayPossible ? undefined : t('accounting.payment.ready.dayMissing')}
        min={today}
        max={lastPossible}
        value={executeOn}
        onChange={setExecuteOn}
      />
      {creation.code !== null && (
        <Alert kind="danger">
          <p>
            {errorText(creation.code)} {creation.code === 'UNKNOWN' && t('accounting.payment.ready.lost')}
            {refusal.numbers.length > 0 &&
              t('accounting.payment.ready.leftOut', { numbers: refusal.numbers.join(', ') })}
          </p>
          {ofEveryone(refusal.problems).map((code) => (
            <p key={code}>{errorText(code)}</p>
          ))}
        </Alert>
      )}
      {earlierFiles.map((file) => (
        <div key={file.number} className={styles.earlier}>
          <DownloadedBefore file={file} />
          <Checkbox
            label={t(`accounting.payment.ready.${NEVER_SENT[file.papers]}`, { number: file.number })}
            checked={neverSent.includes(file.number)}
            onChange={({ target }) =>
              setNeverSent((now) =>
                target.checked ? [...now, file.number] : now.filter((number) => number !== file.number),
              )
            }
          />
        </div>
      ))}
      <div className={page.next}>
        <Button
          loading={busy}
          disabled={included.length === 0 || !canPay || !isDayPossible || !isEachNeverSent}
          onClick={() => void send()}
        >
          {t(`accounting.payment.ready.${hasFile ? SEND[papers] : 'sendByHand'}`)}
        </Button>
        {hasTransfer && (
          <p className={page.muted}>
            {papers === 'both' &&
              `${t('accounting.payment.ready.split', {
                file: ways.filter((way) => way === 'file').length,
                list: ways.filter((way) => way === 'list').length,
              })} `}
            {t(`accounting.payment.ready.${SEND[papers]}Hint`)}
          </p>
        )}
      </div>
    </>
  )
}

/** The problems of the whole payment, which concern no single person. */
const ofEveryone = (problems: readonly { userId: string | null; code: string }[]) =>
  problems.filter(({ userId }) => userId === null).map(({ code }) => code)

const NEVER_SENT = { file: 'neverSent', list: 'neverSentList', both: 'neverSentBoth' } as const

/** What a person gets before what is locked in, which has lines of its own. */
const owedTo = ({ reports }: ReadyPerson) =>
  reports.filter(({ locked }) => !locked).reduce((sum, { amount }) => sum + amount, 0)

type PersonAccountProps = {
  person: ReadyPerson
  /** The file for the bank pays others, and this person is paid from the list beside it. */
  isFromList: boolean
}

function PersonAccount({ person: { account, total, active }, isFromList }: PersonAccountProps) {
  const { t } = useTranslation()
  if (total === 0) return t('accounting.payment.ready.nothing')
  if (account.state === 'none') return t('accounting.payment.ready.noAccount')
  return (
    <span>
      {t('accounting.payment.endsIn', { end: account.ibanEnd })}
      {account.state === 'pending' && <span className={page.note}> {t('accounting.payment.ready.toConfirm')}</span>}
      {account.state === 'held' && <span className={page.note}> {t('accounting.payment.ready.onHold')}</span>}
      {isFromList && <span className={page.note}> {t('accounting.payment.ready.fromList')}</span>}
      {!active && <span className={page.note}> {t('accounting.payment.ready.inactive')}</span>}
    </span>
  )
}
