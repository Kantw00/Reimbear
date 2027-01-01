import type { NationalAccount } from '@reimbear/payments'
import { useTranslation } from '../../../i18n/index.ts'
import type { Address } from './address.ts'
import { useAccountLines } from './national.ts'
import styles from './PaymentSlip.module.css'
import { useCountryNames } from './useCountryNames.ts'

type PaymentSlipProps = {
  name: string
  /** The IBAN, or how it ends. */
  iban: string
  /** The numbers of an account without an IBAN. */
  national?: NationalAccount | null
  address: Address
  /** Who pays. Without it the slip does not say. */
  from?: string | undefined
  /** The account is the one that is paid from, and not one that money goes to. */
  isPayer?: boolean
}

/** What the bank is sent, as a printed slip with a torn lower edge. What is not entered is a rule to fill in. */
export function PaymentSlip({ name, iban, national = null, address, from, isPayer = false }: PaymentSlipProps) {
  const { t } = useTranslation()
  const { nameOf } = useCountryNames()
  const linesOf = useAccountLines()
  const street = `${address.street ?? ''} ${address.buildingNumber ?? ''}`.trim()
  const town = `${address.postCode} ${address.town}`.trim()
  const lines = [
    { label: t(`notices.bank.slip.${isPayer ? 'from' : 'payTo'}`), value: name.trim() },
    ...(national === null
      ? [{ label: t('notices.bank.iban'), value: iban }]
      : linesOf(national, nameOf(national.country))),
    {
      label: t('notices.bank.slip.address'),
      value: street || town ? [street, town, nameOf(address.country)].filter(Boolean).join('\n') : '',
    },
    ...(from === undefined ? [] : [{ label: t('notices.bank.slip.from'), value: from }]),
  ]
  const title = t('notices.bank.slip.title')
  return (
    <section className={styles.ground} aria-label={title}>
      <div className={styles.slip}>
        <h3 className={styles.title}>{title}</h3>
        <dl className={styles.lines}>
          {lines.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd data-blank={value === '' || undefined}>
                {value || <span className={styles.blank}>{t('notices.bank.slip.blank')}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
