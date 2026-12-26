import { can } from '@reimbear/core'
import { Link } from 'react-router'
import { useCompany } from '../../api/company.tsx'
import { EXPENSE_PATHS } from '../../app/expense-paths.ts'
import { Alert, Button, VisuallyHidden } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { ReceiptIcon } from '../../icons/index.ts'
import styles from './reading.module.css'
import type { ReadingStatus } from './readingRoutes.ts'
import type { Reading } from './useReading.ts'

type ReadingNoticeProps = {
  reading: Reading
  status: ReadingStatus | null
  /** Fills in what is still empty, or null when nothing would change. */
  onFill: (() => void) | null
  /** The fields were filled in while the person was there. */
  isFilled: boolean
}

/** Why a reading failed, by what the person can do about it. Any other reason is about the receipt itself. */
const FAILURES: Record<string, 'gone' | 'notReceipt' | 'companyBudget' | 'personBudget'> = {
  busy: 'gone',
  'provider-down': 'gone',
  interrupted: 'gone',
  'pages-missing': 'gone',
  'not-a-receipt': 'notReceipt',
  'company-budget': 'companyBudget',
  'person-budget': 'personBudget',
}
/** These stop the reading for the whole company, until an administrator acts. */
const STOPS = ['key-refused', 'no-credit', 'no-key']

/** What the form of an expense says about the reading of its receipt: how far it is, or why there is none. */
export function ReadingNotice({ reading, status, onFill, isFilled }: ReadingNoticeProps) {
  const { t } = useTranslation()
  const { state, reason, isLate } = reading

  if (state === 'waiting' && !isLate && reason === null) {
    return (
      <p role="status" className={styles.waiting}>
        <ReceiptIcon />
        {t('configure.reading.notice.reading')}
      </p>
    )
  }
  if (state === 'waiting') {
    const why = reason === null ? 'late' : 'away'
    return <Alert title={t(`configure.reading.notice.${why}.title`)}>{t(`configure.reading.notice.${why}.text`)}</Alert>
  }
  if (state === 'done') {
    if (onFill === null) {
      if (!isFilled) return null
      return (
        <p role="status" className={styles.heard}>
          <VisuallyHidden>{t('configure.reading.notice.filled')}</VisuallyHidden>
        </p>
      )
    }
    return (
      <Alert title={t('configure.reading.notice.offer.title')}>
        <div className={styles.offer}>
          <p>{t('configure.reading.notice.offer.text')}</p>
          <Button variant="secondary" onClick={onFill}>
            {t('configure.reading.notice.offer.button')}
          </Button>
        </div>
      </Alert>
    )
  }
  if (state === 'failed' && !STOPS.includes(reason ?? '')) {
    const why = FAILURES[reason ?? ''] ?? 'unreadable'
    return (
      <Alert kind="warning" title={t(`configure.reading.notice.${why}.title`)}>
        {t(`configure.reading.notice.${why}.text`)}
      </Alert>
    )
  }
  if (state === 'off') return null
  if (status?.on) {
    return <Alert title={t('configure.reading.notice.before.title')}>{t('configure.reading.notice.before.text')}</Alert>
  }
  return <Stopped status={status} />
}

/** Receipts are not read in this company. Whoever can change that is led to where it is done. */
function Stopped({ status }: { status: ReadingStatus | null }) {
  const { t } = useTranslation()
  const { current } = useCompany()
  if (!can(current?.roles ?? [], 'settings.manage') || status?.keyOf === 'installation') {
    return (
      <Alert title={t('configure.reading.notice.stopped.title')}>{t('configure.reading.notice.stopped.text')}</Alert>
    )
  }
  const why = status?.state === undefined || status.state === 'off' ? 'noKey' : 'checkKey'
  return (
    <Alert kind="warning" title={t(`configure.reading.notice.${why}.title`)}>
      <p>{t(`configure.reading.notice.${why}.text`)}</p>
      <p>
        <Link to={EXPENSE_PATHS.reading}>{t(`configure.reading.notice.${why}.link`)}</Link>
      </p>
    </Alert>
  )
}
