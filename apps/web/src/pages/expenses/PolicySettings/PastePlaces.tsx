import type { AnyCountry } from '@reimbear/core'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, FormField, Select, useToast, VisuallyHidden } from '../../../components/index.ts'
import { AmountField, AmountQuestion } from '../../../expenses/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { countryName } from '../configure/format.ts'
import { countriesIn } from '../NewExpense/places.ts'
import { BackLink } from './Parts.tsx'
import styles from './PastePlaces.module.css'
import {
  corrected,
  type LeftOut,
  type Marks,
  markIn,
  type PastedLine,
  readPasted,
  type Unread,
  written,
} from './pasted.ts'
import { isAmount, type ReadLine } from './policyTypes.ts'
import { useAskForSheet } from './sheetStore.ts'

/** As many as the server takes at once, and a company can have. */
const MOST_LINES = 2_000
/** As many lines as are shown of a long list. What is wrong is always shown before. */
const AT_ONCE = 100
const QUESTIONS = 3
/** So many names of places stand in a sentence. */
const MOST_NAMED = 5
const isCountryCode = (name: string) => /^[A-Z]{2}$/.test(name)
/** Long enough for somebody who corrects a line in the list. */
const PAUSE = 400

type Kind = 'new' | 'changed' | 'same' | 'amount' | NonNullable<ReadLine['problem']>
type Understood = PastedLine & { kind: Kind; place: ReadLine | null }

/** Many places at once, from a spreadsheet: what was understood stands beside what was pasted, line by line. */
export function PastePlaces() {
  const { t } = useTranslation()
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  return (
    <ConfigurePage title={t('policySettings.paste.title')} intro={t('policySettings.paste.intro')} asked={[settings]}>
      <BackLink to={EXPENSE_PATHS.policyPlaces}>{t('policySettings.places.title')}</BackLink>
      {settings.data && <Paste currency={settings.data.currency} country={settings.data.country as AnyCountry} />}
    </ConfigurePage>
  )
}

/** What the server understood of the lines that have an amount, asked at each pause in the typing. */
function useRead(lines: readonly PastedLine[]) {
  const { i18n } = useTranslation()
  const language = i18n.language as Language
  const body = useMemo(
    () => ({ language, lines: lines.map(({ city, country }) => ({ city, country })) }),
    [language, lines],
  )
  const [asked, setAsked] = useState<typeof body | null>(null)
  const isSendable = lines.length > 0 && lines.length <= MOST_LINES
  useEffect(() => {
    const timer = setTimeout(() => setAsked(isSendable ? body : null), PAUSE)
    return () => clearTimeout(timer)
  }, [body, isSendable])
  const { data, code, loading, reload } = useApi<{ lines: ReadLine[] }>(
    async () => (asked === null ? {} : api.POST('/api/policy/places/read', { body: asked })),
    [asked],
  )
  const isReading = isSendable && (asked !== body || loading)
  return {
    read: isReading || !isSendable ? null : (data?.lines ?? null),
    code: isReading ? null : code,
    isReading,
    reload,
  }
}

type PasteProps = { currency: string; country: AnyCountry }

function Paste({ currency, country }: PasteProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const toast = useToast()
  const locale = useLocale()
  const errorText = useErrorText('policy')
  const readId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const [text, setText] = useState('')
  /** What the person said of the amounts of this list that can mean two. */
  const [marks, setMarks] = useState<Marks>({})
  const [isSaving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const { titles, names, lines, unread, priced } = useMemo(() => {
    const pasted = readPasted(text, { currency, country }, marks)
    return { ...pasted, priced: pasted.lines.filter(({ amount }) => amount !== null) }
  }, [text, currency, country, marks])
  const { read, code, isReading, reload } = useRead(priced)
  useAskForSheet(text.trim() !== '')

  const understood = useMemo((): Understood[] => {
    const places = new Map(priced.map(({ line }, index) => [line, read?.[index] ?? null]))
    return lines.map((line) => {
      const place = places.get(line.line) ?? null
      return { ...line, place, kind: kindOf(line, place) }
    })
  }, [lines, priced, read])
  const count = (...kinds: Kind[]) => understood.filter(({ kind }) => kinds.includes(kind)).length
  const [added, changed, same] = [count('new'), count('changed'), count('same')]
  const wrong = understood.filter(({ kind }) => !['new', 'changed', 'same'].includes(kind))
  // One answer is enough for every amount that is written in the same way.
  const isAskedWith = (one: Understood, other: Understood) =>
    one === other || (one.between !== null && other.between !== null && markIn(one.typed) === markIn(other.typed))
  const questions = wrong
    .filter((line, index) => wrong.findIndex((each) => isAskedWith(each, line)) === index)
    .slice(0, QUESTIONS)
  const moreWrong = wrong.filter((line) => !questions.some((each) => isAskedWith(each, line))).length
  const isKnown = read !== null || (lines.length > 0 && priced.length === 0)
  const isTooLong = priced.length > MOST_LINES

  const outcome =
    lines.length === 0
      ? t('policySettings.paste.nothing')
      : isReading
        ? t('policySettings.paste.reading')
        : [
            t('policySettings.paste.understood', { count: added + changed + same }),
            ...(wrong.length > 0 ? [t('policySettings.paste.notUnderstood', { count: wrong.length })] : []),
          ].join(', ')

  async function save() {
    const places = understood.flatMap(({ kind, place, amount }) =>
      (kind === 'new' || kind === 'changed') && place !== null && amount !== null
        ? [{ country: place.country, city: place.city, cityId: place.cityId, amount, expectedAmount: place.current }]
        : [],
    )
    setRefusal(null)
    setSaving(true)
    const { data, error } = await api.PUT('/api/policy/places', { body: { mode: 'replace', places } })
    if (error) {
      // What counts now stands in the list then, and is what the next try expects.
      if (codeOf(error) === 'CHANGED_MEANWHILE') await reload()
      setSaving(false)
      return setRefusal(refusalIn(error))
    }
    setSaving(false)
    await navigate(EXPENSE_PATHS.policyPlaces)
    toast.show({
      kind: 'success',
      message: [
        ...(data.added > 0 ? [t('policySettings.paste.added', { count: data.added })] : []),
        ...(data.changed > 0 ? [t('policySettings.paste.changedNow', { count: data.changed })] : []),
      ].join(' '),
    })
  }

  function refusalIn(error: object): string {
    if (codeOf(error) !== 'CHANGED_MEANWHILE') return errorText(codeOf(error))
    const what = 'what' in error && Array.isArray(error.what) ? error.what.map(String) : []
    const named = what.slice(0, MOST_NAMED).map((name) => (isCountryCode(name) ? countryName(name, locale) : name))
    return t('policySettings.paste.overtaken', {
      names: `${named.join(', ')}${what.length > MOST_NAMED ? ', …' : ''}`,
    })
  }

  return (
    <div className={styles.paste}>
      <div className={styles.source}>
        <FormField label={t('policySettings.paste.list')} hint={t('policySettings.paste.hint', { currency })}>
          {(control) => (
            <textarea
              {...control}
              className={styles.area}
              rows={13}
              spellCheck={false}
              placeholder={t('policySettings.paste.example')}
              value={text}
              // Another list can be written in another way.
              onPaste={() => setMarks({})}
              onChange={(event) => {
                setText(event.target.value)
                setRefusal(null)
              }}
            />
          )}
        </FormField>
      </div>
      <section aria-labelledby={readId} className={styles.read}>
        <h2 ref={title} id={readId} tabIndex={-1}>
          {outcome}
        </h2>
        <VisuallyHidden>
          <span role="status">{outcome}</span>
        </VisuallyHidden>
        {isTooLong && (
          <Alert kind="warning">{t('policySettings.paste.tooLong', { count: priced.length, most: MOST_LINES })}</Alert>
        )}
        {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
        {isKnown && !isTooLong && (
          <>
            {added + changed + same > 0 && (
              <p className={styles.summary}>
                {[
                  ...(added > 0 ? [t('policySettings.paste.new', { count: added })] : []),
                  ...(changed > 0 ? [t('policySettings.paste.changed', { count: changed })] : []),
                  ...(same > 0 ? [t('policySettings.paste.same', { count: same })] : []),
                ].join(', ')}
              </p>
            )}
            {unread && <UnreadText of={unread} />}
            {questions.map((line) => (
              <Correction
                key={`${line.line} ${line.kind}`}
                line={line}
                money={{ currency, country }}
                onCorrect={(part) => {
                  setText(corrected(text, line, part))
                  // The question goes, and the focus with it.
                  title.current?.focus()
                }}
                onAnswer={(meant) => {
                  setMarks({ ...marks, [markIn(line.typed)]: meant })
                  title.current?.focus()
                }}
              />
            ))}
            {moreWrong > 0 && <p>{t('policySettings.paste.moreWrong', { count: moreWrong })}</p>}
            <ol className={styles.lines}>
              {titles.map((line) => (
                <NoPlace key={line.line} of={line} kind="title" />
              ))}
              {names && <NoPlace of={names} kind="names" />}
              {understood.slice(0, AT_ONCE).map((line) => (
                <Line key={line.line} line={line} currency={currency} />
              ))}
            </ol>
            {understood.length > AT_ONCE && (
              <p className={styles.summary}>
                {t('policySettings.paste.moreLines', { count: understood.length - AT_ONCE })}
              </p>
            )}
          </>
        )}
        {refusal && <Alert kind="danger">{refusal}</Alert>}
      </section>
      <div className={styles.buttons}>
        <Button
          disabled={!isKnown || isTooLong || added + changed === 0}
          loading={isSaving}
          onClick={() => void save()}
        >
          {added > 0 && changed > 0
            ? t('policySettings.paste.saveBoth', { added, changed })
            : changed > 0
              ? t('policySettings.paste.saveChanged', { count: changed })
              : added > 0
                ? t('policySettings.paste.saveNew', { count: added })
                : t('policySettings.paste.saveNothing')}
        </Button>
        <Button variant="secondary" onClick={() => void navigate(EXPENSE_PATHS.policyPlaces)}>
          {t('configure.parts.cancel')}
        </Button>
      </div>
    </div>
  )
}

function kindOf({ amount }: PastedLine, place: ReadLine | null): Kind {
  if (amount === null) return 'amount'
  if (place === null) return 'same'
  if (place.problem !== null) return place.problem
  return place.current === null ? 'new' : place.current === amount ? 'same' : 'changed'
}

/** Says what stands in the list and is not read, such as a second amount. */
function UnreadText({ of: { columns, count, text } }: { of: Unread }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(columns)
  return (
    <Alert>
      {columns.length > 0
        ? t('policySettings.paste.unreadColumns', { count: columns.length, names })
        : t('policySettings.paste.unread', { count, text })}
    </Alert>
  )
}

/** A line that only says what the list is, or what its columns are. */
function NoPlace({ of: { line, text }, kind }: { of: LeftOut; kind: 'title' | 'names' }) {
  const { t } = useTranslation()
  return (
    <li data-kind="names">
      <span className={styles.number}>{line}</span>
      <span>
        {text} <small className={styles.typed}>{t(`policySettings.paste.kinds.${kind}`)}</small>
      </span>
    </li>
  )
}

function Line({
  line: { line, kind, city, country, typed, amount, place },
  currency,
}: {
  line: Understood
  currency: string
}) {
  const { t } = useTranslation()
  const locale = useLocale()
  const isPlace = kind === 'new' || kind === 'changed' || kind === 'same'
  const before = place?.current ?? null
  return (
    <li data-kind={isPlace ? kind : 'wrong'}>
      <span className={styles.number}>{line}</span>
      {isPlace && place?.country ? (
        <span>
          {place.city ?? t('policySettings.places.wholeCountry')} <small>{countryName(place.country, locale)}</small>
          {place.city !== null && place.cityId === null && (
            <small className={styles.typed}>{t('policySettings.paste.typed')}</small>
          )}
        </span>
      ) : (
        <span>
          {city || country || t('policySettings.paste.noName')} {city !== '' && <small>{country}</small>}
        </span>
      )}
      <span className={styles.amount}>
        {amount === null ? typed || t('policySettings.paste.noAmount') : writeLimit(amount, currency, locale)}
      </span>
      <span className={styles.what}>
        {isPlace ? t(`policySettings.paste.kinds.${kind}`) : t('policySettings.paste.kinds.leftOut')}
        {kind === 'changed' && before !== null && <small>{writeLimit(before, currency, locale)}</small>}
      </span>
    </li>
  )
}

/** Says what is wrong with a line. An empty cell has nothing to quote. */
function useWrongText(wrong: Understood, { name, currency }: { name: string; currency: string }): string {
  const { t } = useTranslation()
  const { kind, line, city, country, typed, isDivided, between, foreign } = wrong
  switch (kind) {
    case 'amount':
      if (typed === '') return t('policySettings.paste.wrong.noAmount', { line })
      if (between !== null) return t('policySettings.paste.wrong.two', { line, text: typed })
      if (foreign !== null) {
        // It stands beside the amount, or in another column.
        const text = typed.includes(foreign) ? typed : `${typed} ${foreign}`
        return t('policySettings.paste.wrong.foreign', { line, text, currency })
      }
      return t(`policySettings.paste.wrong.${isDivided ? 'divided' : 'amount'}`, { line, text: typed })
    case 'country':
      if (country === '') return t('policySettings.paste.wrong.noCountry', { line })
      return t('policySettings.paste.wrong.country', { line, text: country })
    case 'twice':
      return t('policySettings.paste.wrong.twice', { line, name })
    default:
      return t('policySettings.paste.wrong.city', { line, text: city })
  }
}

type CorrectionProps = {
  line: Understood
  money: PasteProps
  onCorrect: (part: { country?: string; typed?: string }) => void
  /** Called for an amount that can mean two. */
  onAnswer: (meant: 'decimals' | 'thousands') => void
}

/** What is wrong with a line, and a field for the part that is missing. */
function Correction({ line: wrong, money, onCorrect, onAnswer }: CorrectionProps) {
  const { line, kind, city, country, between } = wrong
  const { currency } = money
  const { t } = useTranslation()
  const locale = useLocale()
  const questionId = useId()
  const [amount, setAmount] = useState<number | null>(null)
  const [chosen, setChosen] = useState('')
  const name = city || country || t('policySettings.paste.line', { line })
  const title = useWrongText(wrong, { name, currency })
  if (between !== null) {
    return (
      <Alert kind="warning" title={title}>
        <p>{t('policySettings.paste.twoText')}</p>
        <AmountQuestion
          id={questionId}
          between={between}
          currency={currency}
          onAnswer={(meant) => onAnswer(meant === between.decimals ? 'decimals' : 'thousands')}
        />
      </Alert>
    )
  }
  const isReady = kind === 'amount' ? isAmount(amount) : chosen !== ''
  function correct() {
    if (kind !== 'amount') return onCorrect({ country: chosen })
    if (amount !== null) onCorrect({ typed: written(amount, money, { locale, foreign: wrong.foreign }) })
  }
  return (
    <Alert kind="warning" title={title}>
      <p>{t(`policySettings.paste.${kind === 'twice' ? 'leftOutTwice' : 'leftOut'}`)}</p>
      {(kind === 'amount' || kind === 'country') && (
        <div className={styles.correction}>
          {kind === 'amount' ? (
            <AmountField
              label={t('policySettings.paste.amountFor', { name, currency })}
              currency={currency}
              value={amount}
              onChange={setAmount}
            />
          ) : (
            <Select
              label={t('policySettings.paste.countryFor', { name })}
              value={chosen}
              onChange={(event) => setChosen(event.target.value)}
            >
              <option value="">{t('policySettings.chooseCountry')}</option>
              {countriesIn(locale).map((one) => (
                <option key={one.code} value={one.code}>
                  {one.name}
                </option>
              ))}
            </Select>
          )}
          <Button variant="secondary" disabled={!isReady} onClick={correct}>
            {t('policySettings.paste.correct')}
          </Button>
        </div>
      )}
    </Alert>
  )
}
