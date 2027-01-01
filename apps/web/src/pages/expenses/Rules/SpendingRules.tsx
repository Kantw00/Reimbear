import { isTwoAmounts } from '@reimbear/core'
import { type ReactNode, type RefObject, useId, useRef, useState } from 'react'
import { Trans } from 'react-i18next'
import { Link } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, useToast } from '../../../components/index.ts'
import { AmountQuestion, useReadAmount } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { typedAmount } from '../configure/format.ts'
import { LevelChoice, type LevelOrOff, LevelWord } from '../configure/LevelChoice.tsx'
import { SaveBar } from '../configure/SaveBar.tsx'
import { SureDialog } from '../configure/SureDialog.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type { SpendingRule } from '../configure/types.ts'
import styles from './Rules.module.css'
import {
  changedIn,
  draftOf,
  fewDaysIn,
  KINDS,
  keepSent,
  OVERTAKEN,
  type RefusedRule,
  type RuleChanges,
  type RuleDraft,
  type RuleKind,
  saveRule,
  withChanges,
  wrongIn,
} from './ruleDraft.ts'

const LEVELS = ['off', 'warn', 'block'] as const
const NAMES = { 'receipt-required': 'receipt', 'max-delay': 'late', duplicate: 'duplicate' } as const

type SpendingRulesProps = {
  rules: SpendingRule[]
  currency: string
  /** Others read the rules. */
  isAdmin: boolean
  /** Reads the rules again. */
  onChanged: () => Promise<void>
}

/** The rules that look at every expense. Nothing changes for anybody until they are saved. */
export function SpendingRules({ rules, currency, isAdmin, onChanged }: SpendingRulesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const saved = draftOf(rules, { currency, locale: locale })
  const [typed, setChanges] = useState<RuleChanges>({})
  const [isAsked, setAsked] = useState(false)
  /** What a rule would do that is more likely a slip of the keyboard. */
  const [doubt, setDoubt] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  const [refused, setRefused] = useState<RefusedRule[]>([])
  // A second try carries the same id, so that a lost answer never makes two rules.
  const [newIds, setNewIds] = useState(freshIds)
  /** The rules that say all there is to know about them. */
  const [opened, setOpened] = useState<readonly RuleKind[]>([])
  const listId = useId()
  const readAmount = useReadAmount()
  const amountField = useRef<HTMLInputElement>(null)
  /** What the administrator changed and has not saved. */
  const changes = keepSent(typed, refused, saved)
  const draft = withChanges(saved, changes)
  const changed = changedIn(draft, saved)
  const wrong = isAsked ? wrongIn(draft) : []

  function settle() {
    setChanges({})
    setAsked(false)
    setRefused([])
  }

  function save() {
    setAsked(true)
    if (wrongIn(draft).length > 0) return
    const days = fewDaysIn(draft, changed)
    if (days === null) void write()
    else setDoubt(t('configure.rules.late.few', { count: days }))
  }

  async function write() {
    setDoubt(null)
    // What was kept of an earlier refusal stays without it.
    setChanges(changes)
    setRefused([])
    setSaving(true)
    const found: typeof refused = []
    for (const kind of changed) {
      const code = await saveRule(kind, draft, { rules, newId: newIds[kind] })
      if (code !== null) found.push({ kind, code, sent: draft, changes })
    }
    await onChanged()
    setSaving(false)
    if (found.length > 0) return setRefused(found)
    settle()
    setNewIds(freshIds())
    toast.show({ kind: 'success', message: t('configure.rules.saved') })
  }

  function typeAmount(amount: string) {
    // What the page wrote itself leaves no doubt.
    setChanges({ ...changes, amount, meant: amount === saved.amount ? saved.meant : readAmount(amount, currency) })
  }
  const amountProblem = () =>
    isTwoAmounts(draft.meant)
      ? t('expenses.parts.amount.unanswered', { text: draft.amount.trim() })
      : t('configure.rules.receipt.wrong')

  const setLevel = (kind: RuleKind, level: LevelOrOff) =>
    setChanges({ ...changes, levels: { ...changes.levels, [kind]: level } })

  /** A rule in a few words, such as "45 days, Blocks". */
  function wordsOf(kind: RuleKind, { levels, amount, days }: RuleDraft): string {
    const level = t(`configure.parts.levels.${levels[kind]}`)
    if (levels[kind] === 'off' || kind === 'duplicate') return level
    const number =
      kind === 'max-delay' ? t('configure.rules.late.count', { count: Number(days) }) : `${currency} ${amount}`
    return `${number}, ${level}`
  }

  const whyOf = (kind: RuleKind, code: string) =>
    OVERTAKEN.includes(code)
      ? t('configure.parts.changedMeanwhile', { now: wordsOf(kind, saved), yours: wordsOf(kind, draft) })
      : errorText(code)
  // Somebody else can have made the rule what was sent: then nothing is left to say about it.
  const shown = refused.filter(({ kind, code }) => changed.includes(kind) || !OVERTAKEN.includes(code))

  const sentence: Record<RuleKind, ReactNode> = {
    'receipt-required': (
      <Trans
        t={t}
        i18nKey="configure.rules.receipt.text"
        values={{ currency }}
        components={{
          amount: isAdmin ? (
            <Short
              label={t('configure.rules.receipt.amount')}
              value={draft.amount}
              error={wrong.includes('receipt-required') ? amountProblem() : undefined}
              onChange={typeAmount}
              field={amountField}
            />
          ) : (
            <Plain>{draft.amount}</Plain>
          ),
        }}
      />
    ),
    'max-delay': (
      <Trans
        t={t}
        i18nKey="configure.rules.late.text"
        components={{
          days: isAdmin ? (
            <Short
              label={t('configure.rules.late.days')}
              value={draft.days}
              error={wrong.includes('max-delay') ? t('configure.rules.late.wrong') : undefined}
              onChange={(days) => setChanges({ ...changes, days })}
            />
          ) : (
            <Plain>{draft.days}</Plain>
          ),
        }}
      />
    ),
    duplicate: t('configure.rules.duplicate.text'),
  }
  const more: Partial<Record<RuleKind, string>> = {
    'receipt-required': t('configure.rules.receipt.more'),
    duplicate: t('configure.rules.duplicate.more'),
  }

  return (
    <Section id="rules" title={t('configure.rules.title')} text={t('configure.rules.explain')}>
      {!isAdmin && <p>{t('configure.rules.readOnly')}</p>}
      <ul className={styles.rules}>
        {KINDS.map((kind) => {
          const name = t(`configure.rules.${NAMES[kind]}.name`)
          const isOpen = opened.includes(kind)
          const moreId = `${listId}${kind}`
          return (
            <li key={kind}>
              <h3>{name}</h3>
              <div className={styles.sentence}>
                <span>{sentence[kind]}</span>
                {kind === 'receipt-required' && (
                  <AmountQuestion
                    id={`${listId}question`}
                    className={styles.question}
                    between={isTwoAmounts(draft.meant) ? draft.meant : null}
                    currency={currency}
                    onAnswer={(meant) => {
                      setChanges({ ...changes, amount: typedAmount(meant, currency, locale), meant })
                      amountField.current?.focus()
                    }}
                  />
                )}
                {more[kind] !== undefined && (
                  <TextButton
                    aria-label={t('configure.rules.moreOf', { action: t('configure.rules.more'), rule: name })}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? moreId : undefined}
                    onClick={() => setOpened(isOpen ? opened.filter((one) => one !== kind) : [...opened, kind])}
                  >
                    {t('configure.rules.more')}
                  </TextButton>
                )}
              </div>
              {isOpen && (
                <p id={moreId} className={styles.more}>
                  {more[kind]}
                </p>
              )}
              {isAdmin ? (
                <LevelChoice
                  name={name}
                  hideName
                  levels={LEVELS}
                  level={draft.levels[kind]}
                  onChange={(level) => setLevel(kind, level)}
                />
              ) : (
                <LevelWord level={draft.levels[kind]} />
              )}
            </li>
          )
        })}
      </ul>
      <p className={listStyles.muted}>
        {t('configure.rules.limits')} <Link to={EXPENSE_PATHS.categories}>{t('configure.rules.limitsLink')}</Link>
      </p>
      {shown.length > 0 && (
        <Alert kind="danger" title={t('configure.accounting.refused')}>
          {shown.map(({ kind, code }) => (
            <p key={kind}>
              {t('configure.accounting.refusedOne', {
                what: t(`configure.rules.${NAMES[kind]}.name`),
                why: whyOf(kind, code),
              })}
            </p>
          ))}
        </Alert>
      )}
      {changed.length > 0 && (
        <SaveBar
          message={t(wrong.length > 0 ? 'configure.parts.notSaved' : 'configure.rules.unsaved')}
          saveLabel={t('configure.rules.save')}
          saving={isSaving}
          onSave={save}
          onDiscard={settle}
        />
      )}
      {doubt !== null && <SureDialog text={doubt} onConfirm={() => void write()} onClose={() => setDoubt(null)} />}
    </Section>
  )
}

const freshIds = (): Record<RuleKind, string> => ({
  'receipt-required': crypto.randomUUID(),
  'max-delay': crypto.randomUUID(),
  duplicate: crypto.randomUUID(),
})

/** Without an element of its own, for a value that is only read in its sentence. */
function Plain({ children }: { children: ReactNode }) {
  return children
}

type ShortProps = {
  label: string
  value: string
  error: string | undefined
  onChange: (value: string) => void
  field?: RefObject<HTMLInputElement | null>
}

/** A number inside a sentence. */
function Short({ label, value, error, onChange, field }: ShortProps) {
  const errorId = useId()
  return (
    <>
      <input
        ref={field}
        className={styles.short}
        aria-label={label}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error !== undefined && (
        <strong id={errorId} className={styles.error}>
          {error}
        </strong>
      )}
    </>
  )
}
