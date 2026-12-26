import type { paths } from '@reimbear/api-types'
import { useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { Alert, Button } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import styles from './Payments.module.css'
import { ProofDialog } from './ProofDialog.tsx'

type Held = paths['/api/bank-accounts/pending']['get']['responses'][200]['content']['application/json']['held'][number]

type HeldAccountProps = {
  account: Held
  onDecided: () => void
  /** Called before the person leaves to sign in again, which the decision can ask for. */
  onLeave?: () => void
}

/**
 * An account that nobody is paid to since a newer one was refused: its owner may have left it. The person who reads
 * this can say that it is still right.
 */
export function HeldAccount({ account, onDecided, onLeave }: HeldAccountProps) {
  const { t } = useTranslation()
  const dates = useDates()
  const titleId = useId()
  const [isOpen, setOpen] = useState(false)
  const { id, person, ibanEnd: end, heldAt } = account
  // The account of the company goes by its holder.
  const name = person?.name ?? account.name
  const use = t('accounting.payment.held.use', { end })
  return (
    <section className={styles.account} aria-labelledby={titleId}>
      <h2 id={titleId}>{t('accounting.payment.held.title', { name })}</h2>
      <Alert kind="warning">
        {t(`accounting.payment.held.${person === null ? 'companyText' : 'text'}`, { date: dates.day(heldAt), end })}
      </Alert>
      {person && (
        <dl>
          <div>
            <dt>{t('auth.email')}</dt>
            <dd>{person.email}</dd>
          </div>
        </dl>
      )}
      <div className={styles.choices}>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {use}
        </Button>
      </div>
      {isOpen && (
        <ProofDialog
          title={t('accounting.payment.held.askTitle')}
          description={t('accounting.payment.held.askText', { name, end })}
          action={use}
          done={t('accounting.payment.held.done', { end })}
          send={(body) => api.POST('/api/bank-accounts/{id}/use-again', { params: { path: { id } }, body })}
          onClose={() => setOpen(false)}
          onDecided={onDecided}
          onLeave={onLeave}
        />
      )}
    </section>
  )
}
