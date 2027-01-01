import { useErrorText } from '../../../api/errors.ts'
import { Badge, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ApproveIcon } from '../../../icons/index.ts'
import styles from './BankAccount.module.css'
import { groupIban, type IbanCheck, isUsable } from './iban-check.ts'

type IbanFieldProps = {
  value: string
  check: IbanCheck
  /** Whether the person wanted to go on. Before that, an IBAN that is only unfinished is not wrong. */
  asked: boolean
  company: string
  onChange: (value: string) => void
}

/** An IBAN, checked as it is typed. */
export function IbanField({ value, check, asked, company, onChange }: IbanFieldProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()

  function error(): string | undefined {
    switch (check.state) {
      case 'good':
      case 'abroad':
      case 'unreachable':
        return undefined
      case 'empty':
        return asked ? t('notices.bank.missing.iban') : undefined
      case 'typing': {
        if (!asked) return undefined
        const { typed, length } = check
        return length === null ? t('notices.bank.check.country') : t('notices.bank.check.short', { typed, length })
      }
      case 'qr':
        return errorText('QR_IBAN')
      default:
        return t(`notices.bank.check.${check.state}`)
    }
  }

  return (
    <div>
      <TextField
        label={t('notices.bank.iban')}
        name="iban"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className={styles.iban}
        value={value}
        onChange={(event) => {
          const { value: typed, selectionStart } = event.target
          // Grouping moves the cursor, so it waits while someone corrects the middle.
          onChange(selectionStart === typed.length ? groupIban(typed) : typed)
        }}
        onBlur={() => onChange(groupIban(value))}
        error={error()}
      />
      {check.state === 'typing' && !asked && (
        <p className={styles.progress}>
          {check.length === null
            ? t('notices.bank.check.start')
            : t('notices.bank.check.progress', { typed: check.typed, length: check.length })}
        </p>
      )}
      <p role="status" className={styles.good}>
        {isUsable(check) && (
          <Badge tone="success" icon={<ApproveIcon />}>
            {t('notices.bank.check.good')}
          </Badge>
        )}
        {(check.state === 'abroad' || check.state === 'unreachable') && (
          <span className={styles.fromList}>{t(`notices.bank.check.${check.state}`, { company })}</span>
        )}
      </p>
    </div>
  )
}
