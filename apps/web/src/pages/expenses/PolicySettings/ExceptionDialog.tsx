import { TRAVEL_CLASSES } from '@reimbear/core'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Select } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Exception, Team, TravelClass } from './policyTypes.ts'
import styles from './TeamExceptions.module.css'
import { keyOf, perOf, ruleFor, type TeamRule } from './teamRules.ts'
import type { useRuleWords } from './useRuleWords.ts'

const GROUPS = ['hotels', 'flights', 'meals', 'limits'] as const

type ExceptionDialogProps = {
  /** The exception to change, or null for a new one. */
  exception: Exception | null
  teams: readonly Team[]
  rules: readonly TeamRule[]
  currency: string
  words: ReturnType<typeof useRuleWords>
  onClose: () => void
  onChanged: () => Promise<void>
  onDone: (message: string) => void
}

/** Gives a team its own amount or class in place of a rule. */
export function ExceptionDialog({
  exception,
  teams,
  rules,
  currency,
  words,
  onClose,
  onChanged,
  onDone,
}: ExceptionDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('policy')
  const formId = useId()
  // A second try carries the same id, so that a lost answer never makes two exceptions.
  const [id] = useState(() => crypto.randomUUID())
  const [teamId, setTeamId] = useState(exception?.teamId ?? teams[0]?.id ?? '')
  const [ruleId, setRuleId] = useState('')
  const [amount, setAmount] = useState(exception?.amount ?? null)
  const [travelClass, setClass] = useState<TravelClass | ''>(exception?.travelClass ?? '')
  const [isAsked, setAsked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  const team = teams.find((each) => each.id === teamId)
  const rule = exception ? ruleFor(exception, rules) : (rules.find((each) => each.id === ruleId) ?? null)
  const taken = new Set((team?.exceptions ?? []).map(keyOf))
  // A rule that is off is off for a team too, so there is nothing to say of it.
  const free = rules.filter((each) => !each.isOff && !each.isInRegion && !taken.has(each.id))
  const per = rule && perOf(rule)
  const isEmpty = per ? amount === null : travelClass === ''
  const isSame = rule !== null && !isEmpty && (per ? amount === rule.amount : travelClass === rule.travelClass)
  const same = isSame ? t('policySettings.teams.same') : undefined
  const name = team?.name ?? ''
  const wordsOf = (of: { amount: number | null; travelClass: TravelClass | null }) =>
    of.amount !== null ? words.amountOf(of.amount) : of.travelClass !== null ? words.classOf(of.travelClass) : null
  const general = rule && wordsOf(rule)
  const chosen = { amount: per ? amount : null, travelClass: per ? null : travelClass || null }

  async function save(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    setRefusal(null)
    if (rule === null || isEmpty || isSame) return
    setSaving(true)
    const { error } = await send(rule)
    await onChanged()
    setSaving(false)
    if (error) return setRefusal(codeOf(error))
    onDone(
      t('policySettings.teams.saved', {
        rule: words.nameOfRule(exception ?? rule),
        value: wordsOf(chosen),
        team: name,
      }),
    )
  }

  function send(rule: TeamRule): Promise<{ error?: unknown }> {
    const { subject, country, city, cityId, categoryId, unit } = rule
    const value = {
      ...(chosen.amount !== null && { amount: chosen.amount }),
      ...(chosen.travelClass !== null && { travelClass: chosen.travelClass }),
    }
    if (exception) {
      const seen = {
        ...(exception.amount !== null && { expectedAmount: exception.amount }),
        ...(exception.travelClass !== null && { expectedClass: exception.travelClass }),
      }
      const body = { ...value, ...seen }
      return api.PATCH('/api/policy/exceptions/{id}', { params: { path: { id: exception.id } }, body })
    }
    const place = subject === 'night' ? { country, city, cityId } : country === null ? {} : { country }
    const limit = subject === 'limit' ? { categoryId, unit } : {}
    // Each subject has a body of its own, and the rule holds just what it needs.
    const body = { id, teamId, subject, ...place, ...limit, ...value }
    return api.POST('/api/policy/exceptions', { body: body as never })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={exception ? t('policySettings.teams.changeTitle', { team: name }) : t('policySettings.teams.add')}
      description={t('policySettings.teams.addText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t(exception ? 'policySettings.teams.save' : 'policySettings.teams.addThis')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={(event) => void save(event)}>
        {refusal && (
          <Alert kind={refusal === 'CHANGED_MEANWHILE' ? 'warning' : 'danger'}>
            {refusal === 'CHANGED_MEANWHILE' && exception
              ? t('configure.parts.changedMeanwhile', { now: wordsOf(exception), yours: wordsOf(chosen) })
              : errorText(refusal)}
          </Alert>
        )}
        {exception === null && (
          <>
            <Select
              label={t('policySettings.teams.team')}
              value={teamId}
              onChange={(event) => {
                setTeamId(event.target.value)
                setRuleId('')
              }}
            >
              {teams.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Select>
            <Select
              label={t('policySettings.teams.rule')}
              hint={free.length === 0 ? t('policySettings.teams.noRule') : undefined}
              value={ruleId}
              error={isAsked && rule === null ? t('policySettings.teams.ruleMissing') : undefined}
              onChange={(event) => setRuleId(event.target.value)}
            >
              <option value="">{t('policySettings.teams.chooseRule')}</option>
              {GROUPS.map((group) => {
                const inGroup = free.filter((each) => each.group === group)
                return (
                  inGroup.length > 0 && (
                    <optgroup key={group} label={t(`policySettings.teams.groups.${group}`)}>
                      {inGroup.map((each) => (
                        <option key={each.id} value={each.id}>
                          {words.nameOfRule(each)}
                        </option>
                      ))}
                    </optgroup>
                  )
                )
              })}
            </Select>
          </>
        )}
        {rule && (
          <p className={styles.compare}>
            <span>{t('policySettings.teams.everybody')}</span>
            <strong>
              {general === null
                ? t(`policySettings.${per === null ? 'classes.any' : 'teams.noAmount'}`)
                : per
                  ? t('policySettings.teams.upTo', { amount: general, per: t(`policySettings.per.${per}`) })
                  : general}
            </strong>
          </p>
        )}
        {rule &&
          (per === null ? (
            <Select
              label={t('policySettings.teams.classFor', { team: name })}
              value={travelClass}
              error={isAsked && isEmpty ? t('policySettings.teams.classMissing') : same}
              onChange={(event) => setClass(event.target.value as TravelClass | '')}
            >
              <option value="">{t('policySettings.teams.chooseClass')}</option>
              {TRAVEL_CLASSES.map((one) => (
                <option key={one} value={one}>
                  {words.classOf(one)}
                </option>
              ))}
            </Select>
          ) : (
            <AmountField
              label={t('policySettings.teams.amountFor', {
                rule: words.nameOfRule(exception ?? rule),
                team: name,
                currency,
              })}
              currency={currency}
              value={amount}
              error={isAsked && isEmpty ? t('policySettings.wrong.amount') : same}
              onChange={setAmount}
            />
          ))}
      </form>
    </Dialog>
  )
}
