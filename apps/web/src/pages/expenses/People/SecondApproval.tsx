import { formatAmount } from '@reimbear/core'
import { useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Select, Skeleton, Switch, useToast } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import { approversOf, type Company } from './company.ts'
import { FormDialog } from './FormDialog.tsx'
import styles from './People.module.css'

/** Above an amount, a second person approves too. */
export function SecondApproval({ company }: { company: Company }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const title = useId()
  const [open, setOpen] = useState(false)
  const { data, code, reload } = useApi(() => api.GET('/api/accounting-settings'), [])
  const approvers = approversOf(company)
  const isPossible = approvers.length > 1

  function text() {
    if (!data) return code === null ? <Skeleton lines={2} /> : <p>{errorText(code)}</p>
    const { secondApprovalAbove: above, secondApproverId, currency } = data
    if (above === null) {
      return (
        <p>
          {t('notices.people.second.off')}
          {!isPossible && ` ${t('notices.people.second.needsTwo')}`}
        </p>
      )
    }
    const amount = formatAmount(above, currency, locale)
    const approver = approvers.find(({ id }) => id === secondApproverId)
    if (approver) return <p>{t('notices.people.second.on', { amount, name: approver.name })}</p>
    return (
      <Alert kind="warning" title={t('notices.people.second.goneTitle')}>
        {t('notices.people.second.gone', { amount })}
      </Alert>
    )
  }

  return (
    <section className={styles.section} aria-labelledby={title}>
      <div className={styles.sectionHeading}>
        <div className={styles.words}>
          <h2 id={title}>{t('notices.people.second.title')}</h2>
          {text()}
        </div>
        <Button
          variant="secondary"
          // One that is on can always be turned off.
          disabled={!data || (!isPossible && data.secondApprovalAbove === null)}
          onClick={() => setOpen(true)}
        >
          {t('notices.people.second.change')}
        </Button>
      </div>
      {open && data && (
        <SecondApprovalDialog
          company={company}
          currency={data.currency}
          saved={{ above: data.secondApprovalAbove, approverId: data.secondApproverId }}
          onSaved={reload}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  )
}

type SecondApprovalDialogProps = {
  company: Company
  currency: string
  saved: { above: number | null; approverId: string | null }
  onSaved: () => Promise<void>
  onClose: () => void
}

function SecondApprovalDialog({ company, currency, saved, onSaved, onClose }: SecondApprovalDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const approvers = approversOf(company)
  // Whoever opens this to turn it on does not have to turn it on twice.
  const [isOn, setOn] = useState(true)
  const [above, setAbove] = useState(saved.above)
  const [approverId, setApproverId] = useState(saved.approverId ?? '')
  const [asked, setAsked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const approver = approvers.find(({ id }) => id === approverId)
  const isAmount = above !== null && above > 0

  async function onSubmit() {
    setAsked(true)
    if (isOn && !(isAmount && approver)) return
    setSaving(true)
    const { error } = await api.PATCH('/api/accounting-settings', {
      body: isOn
        ? { secondApprovalAbove: above, secondApproverId: approver?.id ?? null }
        : { secondApprovalAbove: null, secondApproverId: null },
    })
    if (!error) await onSaved()
    setSaving(false)
    if (error) return setCode(codeOf(error))
    toast.show({ kind: 'success', message: t('notices.people.second.saved') })
    onClose()
  }

  return (
    <FormDialog
      title={t('notices.people.second.title')}
      description={t('notices.people.second.applies')}
      action={t('notices.save')}
      saving={saving}
      refusal={code === null ? undefined : errorText(code)}
      onClose={onClose}
      onSubmit={() => void onSubmit()}
    >
      <Switch
        label={t('notices.people.second.switch')}
        checked={isOn}
        onChange={(event) => setOn(event.target.checked)}
      />
      {isOn && (
        <>
          <AmountField
            label={t('notices.people.second.above', { currency })}
            currency={currency}
            value={above}
            onChange={setAbove}
            error={asked && !isAmount ? t('notices.people.second.missing') : undefined}
          />
          <Select
            label={t('notices.people.second.approver')}
            value={approver?.id ?? ''}
            error={asked && !approver ? t('notices.people.missing.person') : undefined}
            onChange={(event) => setApproverId(event.target.value)}
          >
            <option value="">{t('notices.people.choosePerson')}</option>
            <Choices of={approvers} />
          </Select>
        </>
      )}
    </FormDialog>
  )
}
