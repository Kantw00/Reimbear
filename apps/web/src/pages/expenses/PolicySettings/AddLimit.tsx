import { LIMIT_UNITS } from '@reimbear/core'
import { type FormEvent, type Ref, useId, useState } from 'react'
import { Button, Dialog, Select } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import listStyles from '../configure/configure.module.css'
import { TextButton } from '../configure/TextButton.tsx'
import type { Category } from '../configure/types.ts'
import { limitId, withLimit } from './draft.ts'
import { useEditing } from './editing.ts'
import { isAmount, type LimitUnit } from './policyTypes.ts'

/** Adds a sentence to the other limits. It warns at first, as most of them do. */
export function AddLimit({ categories, ref }: { categories: readonly Category[]; ref: Ref<HTMLButtonElement> }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <TextButton ref={ref} onClick={() => setOpen(true)}>
        {t('policySettings.limits.add')}
      </TextButton>
      {isOpen && <LimitDialog categories={categories} onClose={() => setOpen(false)} />}
    </>
  )
}

function LimitDialog({ categories, onClose }: { categories: readonly Category[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { draft, change, context } = useEditing()
  const formId = useId()
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [unit, setUnit] = useState<LimitUnit>('expense')
  const [isAsked, setAsked] = useState(false)
  const limit = { categoryId, unit }
  const isThere = draft.limits.some((each) => limitId(each) === limitId(limit))

  function add(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    if (categoryId === '' || !isAmount(amount) || isThere) return
    change(withLimit(draft, limit, amount, context))
    onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('policySettings.limits.add')}
      description={t('policySettings.limits.addText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId}>
            {t('policySettings.limits.addThis')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} noValidate onSubmit={add}>
        <Select
          label={t('policySettings.limits.what')}
          value={categoryId}
          error={
            isAsked && categoryId === ''
              ? t('policySettings.limits.whatMissing')
              : isThere
                ? t('policySettings.limits.there')
                : undefined
          }
          onChange={(event) => setCategoryId(event.target.value)}
        >
          <option value="">{t('policySettings.limits.choose')}</option>
          {categories
            .filter(({ archived }) => !archived)
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </Select>
        <div className={listStyles.pair}>
          <AmountField
            label={t('policySettings.limits.amount', { currency: context.currency })}
            currency={context.currency}
            value={amount}
            error={isAsked && !isAmount(amount) ? t('policySettings.wrong.amount') : undefined}
            onChange={setAmount}
          />
          <Select
            label={t('policySettings.limits.per')}
            value={unit}
            onChange={(event) => setUnit(event.target.value as LimitUnit)}
          >
            {LIMIT_UNITS.map((one) => (
              <option key={one} value={one}>
                {t(`policySettings.limits.units.${one}`)}
              </option>
            ))}
          </Select>
        </div>
      </form>
    </Dialog>
  )
}
