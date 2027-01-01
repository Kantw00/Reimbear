import type { AnyCountry, RegionalLocale } from '@reimbear/core'
import { type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Trans } from 'react-i18next'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { useToast } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import {
  BookIcon,
  CategoryIcon,
  HotelIcon,
  MealIcon,
  ReceiptIcon,
  RefuseIcon,
  TrainIcon,
} from '../../../icons/index.ts'
import { countryName } from '../configure/format.ts'
import { SureDialog } from '../configure/SureDialog.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type { AccountingSettings, Category } from '../configure/types.ts'
import { AddLimit } from './AddLimit.tsx'
import { CompanyCity } from './CompanyCity.tsx'
import {
  type Context,
  countChanges,
  type Draft,
  doubtsIn,
  draftOf,
  ELSEWHERE,
  type LimitKey,
  LONG_FROM,
  limitId,
  lineOfGap,
  nightIn,
  sheetOf,
  WORDS_LENGTH,
  withAmount,
  wrongIn,
} from './draft.ts'
import { ExampleNight, ExampleSource } from './ExampleSource.tsx'
import { EditingContext } from './editing.ts'
import { Meals } from './Meals.tsx'
import { Leads, LevelKey, OwnText, Part } from './Parts.tsx'
import { PolicyBar } from './PolicyBar.tsx'
import { PolicyPaper } from './PolicyPaper.tsx'
import styles from './PolicySheet.module.css'
import type { Policy, Team } from './policyTypes.ts'
import { Gap, GapQuestion, Rule, WordGap, WrongText } from './Rule.tsx'
import { Start } from './Start.tsx'
import { useHeldSheet } from './sheetStore.ts'
import { useAskBeforeClosing } from './useAskBeforeClosing.ts'

type PolicySheetProps = {
  policy: Policy
  categories: readonly Category[]
  settings: AccountingSettings
  /** Others read the sheet. */
  isAdmin: boolean
  /** Reads the policy again. */
  onChanged: () => Promise<void>
}

/** The whole policy of a company on one sheet of paper. Nothing changes for anybody until it is saved. */
export function PolicySheet({ policy, categories, settings, isAdmin, onChanged }: PolicySheetProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText('policy')
  const { currency, distanceUnit } = settings
  const country = settings.country as AnyCountry
  const context = useMemo(
    (): Context => ({ currency, country, distanceUnit, locale }),
    [currency, country, distanceUnit, locale],
  )
  const { held, isOvertaken, change: keep, hold } = useHeldSheet(policy, context)
  const [opened, setOpened] = useState<string | null>(null)
  const [isAsked, setAsked] = useState(false)
  const [doubts, setDoubts] = useState<readonly string[]>([])
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  /** Somebody else entered an amount for everywhere else, which this person read only when they saved theirs. */
  const [isNightOvertaken, setNightOvertaken] = useState(false)
  const idPrefix = useId()
  const sheet = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const addLimit = useRef<HTMLButtonElement>(null)

  // What this person has just saved is newer than what the page has read.
  const rules = held && held.version > (policy.version ?? 0) ? held.base : policy.rules
  const { elsewhere, places } = policy.nights
  const saved = useMemo(() => draftOf(rules, context), [rules, context])
  const draft = held?.draft ?? saved
  const isNew = !policy.isSet
  const needsNight = isAdmin && elsewhere === null && places === 0
  // One that the draft holds, such as that of the example, does not go because a place has an amount now.
  const hasNight = held?.hasOwnNight || (elsewhere === null && (draft.gaps[ELSEWHERE] ?? '') !== '')
  const nightGap = needsNight ? 'needed' : isAdmin && hasNight ? 'offered' : null
  const wrong = useMemo(() => (isAsked ? wrongIn(draft, context, nightGap) : {}), [isAsked, draft, context, nightGap])
  const editing = useMemo(
    () => ({
      ...{ draft, isNew, context, wrong, opened },
      // The amount for everywhere else is no part of the sheet, and still counts already.
      saved: { ...saved, ...withAmount(saved, ELSEWHERE, elsewhere, context) },
      homeName: policy.from,
      isReadOnly: !isAdmin,
      // Of one line of the meals, the same is said once. Two amounts are said with what was typed.
      errorId: (gap: string) => `${idPrefix}${wrong[gap] === 'two' ? gap : lineOfGap(gap)}.${wrong[gap]}`,
      fieldId: (gap: string) => `${idPrefix}${gap}.field`,
      change: (part: Partial<Draft>) =>
        keep((now) => ({
          ...(now ?? { base: policy.rules, version: policy.version ?? 0, example: null }),
          draft: { ...(now?.draft ?? saved), ...part },
          ...(part.gaps && part.gaps[ELSEWHERE] !== draft.gaps[ELSEWHERE] && { hasOwnNight: true }),
        })),
      open: setOpened,
    }),
    [draft, saved, isNew, isAdmin, context, wrong, opened, idPrefix, keep, policy, elsewhere],
  )
  // The first number that is missing can be far up the sheet.
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (tries > 0) sheet.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [tries])
  // The button that discards goes with what it discards.
  const [discards, setDiscards] = useState(0)
  useEffect(() => {
    if (discards > 0) title.current?.focus()
  }, [discards])

  const night = nightGap === null ? null : nightIn(draft, context)
  const hasOtherNight = nightGap !== null && (draft.gaps[ELSEWHERE] ?? '').trim() !== '' && (night ?? -1) !== elsewhere
  const count = countChanges(draft, saved, context) + (hasOtherNight ? 1 : 0)
  const isHeld = held !== null && (isNew || count > 0)
  useAskBeforeClosing(isHeld)

  if (isNew && isAdmin && held === null) {
    return (
      <Start
        rules={policy.rules}
        context={context}
        titleRef={title}
        onStart={(start) => hold({ base: policy.rules, version: policy.version ?? 0, ...start })}
      />
    )
  }

  const example = held?.example ?? null
  const categoryName = (id: string) =>
    (categories.find((each) => each.id === id) ?? policy.categories.find((each) => each.id === id))?.name ?? '–'

  function save() {
    setAsked(true)
    setRefusal(null)
    setNightOvertaken(false)
    if (Object.keys(wrongIn(draft, context, nightGap)).length > 0) return setTries((now) => now + 1)
    const { days, shut } = doubtsIn(draft, saved, context)
    const found = [
      ...(days === null ? [] : [t('configure.rules.late.few', { count: days })]),
      ...shut.map((id) => t('policySettings.limits.shut', { name: categoryName(id) })),
      ...saved.limits.flatMap(lostWith),
    ]
    if (found.length > 0) setDoubts(found)
    else void write()
  }

  /** What teams have in place of a limit goes with it, which nobody would see on the sheet. */
  function lostWith(limit: LimitKey): string[] {
    if (draft.limits.some((each) => limitId(each) === limitId(limit))) return []
    const teams = (policy.teams ?? []).filter(({ exceptions }) =>
      exceptions.some(
        ({ subject, categoryId, unit }) =>
          subject === 'limit' && categoryId === limit.categoryId && unit === limit.unit,
      ),
    )
    if (teams.length === 0) return []
    return [
      t('policySettings.limits.lost', {
        limit: t(`policySettings.limits.names.${limit.unit}`, { name: categoryName(limit.categoryId) }),
        teams: new Intl.ListFormat(locale, { type: 'conjunction' }).format(teams.map(({ name }) => name)),
      }),
    ]
  }

  async function write() {
    setDoubts([])
    setSaving(true)
    const code = (await saveNight()) ?? (await saveRules())
    await onChanged()
    setSaving(false)
    if (code !== null) return
    hold(null)
    setAsked(false)
    setOpened(null)
    toast.show({ kind: 'success', message: t('policySettings.saved') })
  }

  /**
   * Saves the amount for everywhere else, before the rule that needs it. Until then, nobody reads it. When another one
   * counts than the sheet shows, nothing is saved: the person reads both first, and saves again.
   */
  async function saveNight(): Promise<string | null> {
    if (night === null || night === elsewhere) return null
    const everywhere = { country: null, city: null, cityId: null, amount: night, expectedAmount: elsewhere }
    const { error } = await api.PUT('/api/policy/places', { body: { mode: 'replace', places: [everywhere] } })
    if (!error) return null
    if (codeOf(error) !== 'CHANGED_MEANWHILE') return refused(error)
    keep((now) => now && { ...now, hasOwnNight: true })
    setNightOvertaken(true)
    return codeOf(error)
  }

  async function saveRules(): Promise<string | null> {
    const version = held?.version ?? policy.version ?? 0
    const { data, error } = await api.PUT('/api/policy', { body: { version, ...sheetOf(draft, rules, context) } })
    if (error) return refused(error)
    keep({ base: data.rules, version: data.version ?? version, draft: draftOf(data.rules, context), example: null })
    return null
  }

  /** Says why the server refused, and what it means by the names that it gives. */
  function refused(error: object): string {
    const code = codeOf(error)
    // The page reads the sheet again, and what was typed is put on it.
    if (code === 'CHANGED_MEANWHILE') return code
    const what = 'what' in error && Array.isArray(error.what) ? error.what.map((one) => nameOf(String(one))) : []
    setRefusal([errorText(code), ...(what.length > 0 ? [`${what.join(', ')}.`] : [])].join(' '))
    return code
  }
  function nameOf(what: string): string {
    if (Object.hasOwn(RULE_NAMES, what)) return t(`policySettings.names.${what as keyof typeof RULE_NAMES}`)
    if (/^[A-Z]{2}$/.test(what)) return countryName(what, locale)
    return categories.some(({ id }) => id === what) ? categoryName(what) : what
  }

  function discard() {
    hold(null)
    setAsked(false)
    setRefusal(null)
    setNightOvertaken(false)
    setOpened(null)
    setDiscards((now) => now + 1)
  }

  const message =
    refusal !== null
      ? `${t('policySettings.bar.refused')} ${refusal}`
      : Object.keys(wrong).length > 0
        ? t('policySettings.bar.wrong')
        : isNightOvertaken && night !== null && elsewhere !== null && hasOtherNight
          ? `${t('policySettings.bar.refused')} ${t('policySettings.bar.nightOvertaken', {
              now: writeLimit(elsewhere, currency, locale),
              yours: writeLimit(night, currency, locale),
            })}`
          : isOvertaken
            ? t('policySettings.bar.overtaken')
            : isNew
              ? t('policySettings.bar.new')
              : t('policySettings.bar.unsaved', { count })

  const strong = <strong />
  const classes = [
    { value: '', text: t('policySettings.classes.any') },
    ...(['economy', 'premium-economy', 'business', 'first'] as const).map((value) => ({
      value,
      text: t(`policySettings.classes.${value}`),
    })),
  ]
  const trainClasses = (['second', 'first'] as const).map((value) => ({
    value,
    text: t(`policySettings.trainClasses.${value}`),
  }))
  const flight = (rule: 'shortFlight' | 'longFlight') => (
    <Rule id={rule} name={t(`policySettings.names.${rule}`)}>
      <Trans
        t={t}
        i18nKey={`policySettings.sentences.${rule}`}
        components={{
          strong,
          days: <Gap id={rule} label={t(`policySettings.gaps.${rule}`)} />,
          class: <WordGap id={`${rule}.class`} label={t(`policySettings.gaps.${rule}Class`)} words={classes} />,
        }}
      />
    </Rule>
  )

  return (
    <EditingContext value={editing}>
      <div ref={sheet}>
        <PolicyPaper>
          <SheetHead policy={policy} isAdmin={isAdmin} locale={locale} titleRef={title} />

          <Part title={t('policySettings.parts.meals')} icon={<MealIcon />}>
            <ul className={styles.rules}>
              <Rule id="meals" name={t('policySettings.names.meals')} below={<Meals />}>
                <Trans t={t} i18nKey="policySettings.sentences.meals" values={{ currency }} components={{ strong }} />
              </Rule>
              <Rule id="guests" name={t('policySettings.names.guests')}>
                <Trans
                  t={t}
                  i18nKey="policySettings.sentences.guests"
                  values={{ currency }}
                  components={{
                    strong,
                    amount: <Gap id="guests" label={t('policySettings.gaps.guests', { currency })} />,
                  }}
                />
              </Rule>
            </ul>
            {example?.meals && <ExampleSource {...example.meals} home={country} />}
            <p className={styles.quiet}>{t('policySettings.notes.meals')}</p>
          </Part>

          <Part title={t('policySettings.parts.hotels')} icon={<HotelIcon />}>
            <ul className={styles.rules}>
              <Rule
                id="hotels"
                name={t('policySettings.names.hotels')}
                below={
                  <>
                    {nightGap !== null && (
                      <div className={styles.night}>
                        <p className={styles.definition}>
                          <Trans
                            t={t}
                            i18nKey="policySettings.sentences.elsewhere"
                            values={{ currency }}
                            components={{
                              strong,
                              amount: <Gap id={ELSEWHERE} label={t('policySettings.gaps.elsewhere', { currency })} />,
                            }}
                          />
                        </p>
                        <GapQuestion gap={ELSEWHERE} />
                        <WrongText gap={ELSEWHERE} />
                        {example && <ExampleNight source={example.nightsFrom} />}
                      </div>
                    )}
                    <Leads to={EXPENSE_PATHS.policyPlaces} title={t('policySettings.places.title')}>
                      {needsNight
                        ? t('policySettings.places.none')
                        : placesIn(places, elsewhere === null ? null : writeLimit(elsewhere, currency, locale))}
                    </Leads>
                  </>
                }
              >
                <Trans t={t} i18nKey="policySettings.sentences.hotels" components={{ strong }} />
              </Rule>
              <Rule id="hotelBooking" name={t('policySettings.names.hotelBooking')}>
                <Trans
                  t={t}
                  i18nKey="policySettings.sentences.hotelBooking"
                  components={{
                    strong,
                    days: <Gap id="hotelBooking" label={t('policySettings.gaps.hotelBooking')} />,
                  }}
                />
              </Rule>
            </ul>
            <p className={styles.quiet}>{t('policySettings.notes.hotels')}</p>
          </Part>

          <Part title={t('policySettings.parts.travel')} icon={<TrainIcon />}>
            <ul className={styles.rules}>
              {flight('shortFlight')}
              {flight('longFlight')}
              <Rule id="train" name={t('policySettings.names.train')}>
                <Trans
                  t={t}
                  i18nKey="policySettings.sentences.train"
                  components={{
                    strong,
                    class: (
                      <WordGap id="train.class" label={t('policySettings.gaps.trainClass')} words={trainClasses} />
                    ),
                  }}
                />
              </Rule>
            </ul>
            <div>
              <p className={styles.definition}>
                <Trans
                  t={t}
                  i18nKey={`policySettings.sentences.long.${distanceUnit}`}
                  components={{
                    distance: <Gap id={LONG_FROM} label={t(`policySettings.gaps.longFrom.${distanceUnit}`)} />,
                    city: <CompanyCity />,
                  }}
                />
              </p>
              <WrongText gap={LONG_FROM} />
            </div>
          </Part>

          <Part title={t('policySettings.parts.limits')} icon={<CategoryIcon />}>
            {draft.limits.length > 0 && (
              <ul className={styles.rules}>
                {draft.limits.map((limit) => {
                  const id = limitId(limit)
                  const name = categoryName(limit.categoryId)
                  return (
                    <Rule
                      key={id}
                      id={id}
                      name={t(`policySettings.limits.names.${limit.unit}`, { name })}
                      action={
                        <TextButton
                          onClick={() => {
                            editing.change({ limits: draft.limits.filter((each) => each !== limit) })
                            // This button goes with its line.
                            addLimit.current?.focus()
                          }}
                        >
                          {t('policySettings.limits.remove')}
                        </TextButton>
                      }
                    >
                      <Trans
                        t={t}
                        i18nKey={`policySettings.sentences.limit.${limit.unit}`}
                        values={{ currency }}
                        components={{
                          what: <strong>{name}</strong>,
                          amount: (
                            <Gap
                              id={id}
                              label={`${t(`policySettings.limits.names.${limit.unit}`, { name })}, ${currency}`}
                            />
                          ),
                        }}
                      />
                    </Rule>
                  )
                })}
              </ul>
            )}
            {isAdmin ? (
              <div>
                <AddLimit ref={addLimit} categories={categories} />
              </div>
            ) : (
              draft.limits.length === 0 && <p className={styles.quiet}>{t('policySettings.nothing')}</p>
            )}
          </Part>

          <Part title={t('policySettings.parts.every')} icon={<ReceiptIcon />}>
            <ul className={styles.rules}>
              <Rule id="receipt" name={t('configure.rules.receipt.name')} more={t('configure.rules.receipt.more')}>
                <Trans
                  t={t}
                  i18nKey="policySettings.sentences.receipt"
                  values={{ currency }}
                  components={{
                    strong,
                    amount: <Gap id="receipt" label={t('policySettings.gaps.receipt', { currency })} />,
                  }}
                />
              </Rule>
              <Rule id="delay" name={t('configure.rules.late.name')}>
                <Trans
                  t={t}
                  i18nKey="policySettings.sentences.delay"
                  components={{ strong, days: <Gap id="delay" label={t('policySettings.gaps.delay')} /> }}
                />
              </Rule>
              <Rule
                id="duplicate"
                name={t('configure.rules.duplicate.name')}
                more={t('configure.rules.duplicate.more')}
              >
                <Trans t={t} i18nKey="policySettings.sentences.duplicate" components={{ strong }} />
              </Rule>
            </ul>
          </Part>

          <Part title={t('policySettings.parts.never')} icon={<RefuseIcon />}>
            <OwnText
              label={t('policySettings.parts.never')}
              hint={t('policySettings.never.hint')}
              value={draft.neverPaid}
              maxLength={10_000}
              error={wrong.neverPaid && t('policySettings.wrong.neverPaid')}
              onChange={(neverPaid) => editing.change({ neverPaid })}
            >
              <ul className={styles.never}>
                {[...new Set(draft.neverPaid.split('\n').map((line) => line.trim()))]
                  .filter((line) => line !== '')
                  .map((line) => (
                    <li key={line}>{line}</li>
                  ))}
              </ul>
            </OwnText>
          </Part>

          <Part title={t('policySettings.parts.words')} icon={<BookIcon />}>
            <OwnText
              label={t('policySettings.parts.words')}
              hint={t('policySettings.words.hint')}
              value={draft.words}
              maxLength={WORDS_LENGTH}
              error={undefined}
              onChange={(words) => editing.change({ words })}
            >
              <p className={styles.own}>{draft.words}</p>
            </OwnText>
          </Part>
        </PolicyPaper>
      </div>
      <p className={styles.quiet}>{t('policySettings.notes.regulation')}</p>
      {isHeld && <PolicyBar message={message} isSaving={isSaving} onSave={save} onDiscard={discard} />}
      {doubts.length > 0 && (
        <SureDialog text={doubts.join(' ')} onConfirm={() => void write()} onClose={() => setDoubts([])} />
      )}
    </EditingContext>
  )

  function placesIn(count: number, night: string | null): string {
    if (count === 0)
      return night === null ? t('policySettings.places.nothing') : t('policySettings.places.only', { night })
    const places = t('policySettings.places.count', { count })
    return night === null ? places : t('policySettings.places.both', { places, night })
  }
}

/** The names by which the API says which rule it means. */
const RULE_NAMES = {
  ...{ meals: '', guests: '', hotels: '', hotelBooking: '', shortFlight: '', longFlight: '', train: '' },
  ...{ receipt: '', delay: '' },
}

type SheetHeadProps = {
  policy: Policy
  isAdmin: boolean
  locale: RegionalLocale
  titleRef: Ref<HTMLHeadingElement>
}

function SheetHead({ policy, isAdmin, locale, titleRef }: SheetHeadProps): ReactNode {
  const { t } = useTranslation()
  const company = useCompany().current?.name ?? ''
  const { changedOn, teams = [] } = policy
  return (
    <div className={styles.head}>
      <div>
        <h2 ref={titleRef} tabIndex={-1}>
          {t('policySettings.title', { company })}
        </h2>
        <p>
          {changedOn === null
            ? t(isAdmin ? 'policySettings.notSaved' : 'policySettings.notWritten')
            : t('policySettings.changedOn', { day: writeDay(changedOn, locale) })}
        </p>
        {!isAdmin && <p>{t('configure.rules.readOnly')}</p>}
      </div>
      <LevelKey />
      <Leads to={EXPENSE_PATHS.policyTeams} title={t('policySettings.teams.title')}>
        {exceptionsIn(teams)}
      </Leads>
    </div>
  )

  function exceptionsIn(all: readonly Team[]): string {
    const named = all.filter(({ exceptions }) => exceptions.length > 0)
    const [first] = named
    if (first === undefined) return t('policySettings.teams.none')
    const count = named.reduce((sum, { exceptions }) => sum + exceptions.length, 0)
    const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(named.map(({ name }) => name))
    return t('policySettings.teams.count', { count, names })
  }
}
