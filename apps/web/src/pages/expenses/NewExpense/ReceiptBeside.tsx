import { type ReactNode, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button } from '../../../components/index.ts'
import { ReceiptView } from '../../../expenses/index.ts'
import { ReceiptToRead } from '../../../expenses/reading/ReceiptToRead.tsx'
import type { Reader } from '../../../expenses/reading/useReader.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import page from './NewExpense.module.css'
import styles from './ReceiptBeside.module.css'
import type { useReceipt } from './useReceipt.ts'

type ReceiptBesideProps = {
  receipt: ReturnType<typeof useReceipt>
  /** Whether the expense has a receipt on the server. */
  hasReceipt: boolean
  reader: Reader
  /** What the person says when there is no receipt and the company asks for one. */
  lost: ReactNode
  /** The fields. */
  children: ReactNode
}

/**
 * The receipt on one side and the fields on the other. On a phone the receipt lies above the fields, with its upper
 * part on show until the person asks for the whole of it. Without a receipt there is only the way to add it.
 */
export function ReceiptBeside({ receipt, hasReceipt, reader, lost, children }: ReceiptBesideProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('receipt')
  const [isWhole, setWhole] = useState(false)
  const [isChoosing, setChoosing] = useState(false)
  const { file, state, share, code } = receipt

  const drop = (
    <div className={styles.drop}>
      <ReceiptToRead
        reader={reader}
        onFile={(chosen) => {
          setChoosing(false)
          void receipt.send(chosen)
        }}
      />
      <button type="button" className={page.textButton} onClick={() => setChoosing(false)}>
        {t(hasReceipt ? 'expenses.form.receipt.keep' : 'expenses.form.receipt.notNow')}
      </button>
    </div>
  )

  if (!hasReceipt && file === null) {
    return (
      <div className={styles.alone}>
        {isChoosing ? (
          drop
        ) : (
          <Button variant="secondary" onClick={() => setChoosing(true)}>
            {t('expenses.form.receipt.add')}
          </Button>
        )}
        {lost}
        {children}
      </div>
    )
  }
  return (
    <div className={styles.split}>
      <section
        aria-label={t('expenses.form.receipt.region')}
        className={styles.receipt}
        data-whole={isWhole || undefined}
      >
        {isChoosing ? (
          drop
        ) : (
          <>
            {state === 'sending' && (
              <p role="status" className={styles.progress}>
                {/* Announced once: the number would be read out again and again. */}
                {t('expenses.form.receipt.sending')}{' '}
                <span aria-hidden="true">{writePercent(Math.round(share * 100) * 100, locale)}</span>
              </p>
            )}
            {state === 'failed' && code !== null && (
              <Alert kind="danger" title={t('expenses.form.receipt.failed')}>
                <p>{errorText(code)}</p>
                <div className={styles.ways}>
                  <Button variant="secondary" onClick={() => file && void receipt.send(file)}>
                    {t('expenses.form.save.retry')}
                  </Button>
                  <Button variant="quiet" onClick={receipt.forget}>
                    {t('expenses.form.receipt.without')}
                  </Button>
                </div>
              </Alert>
            )}
            {receipt.isKnown && <Alert>{t('expenses.form.receipt.known')}</Alert>}
            <ReceiptView receipt={state === 'none' ? receipt.receipt : null} file={file} />
            <div className={styles.links}>
              <button type="button" className={styles.more} aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
                {t(isWhole ? 'expenses.form.receipt.less' : 'expenses.form.receipt.whole')}
              </button>
              {state !== 'sending' && (
                <button type="button" className={page.textButton} onClick={() => setChoosing(true)}>
                  {t('expenses.form.receipt.replace')}
                </button>
              )}
            </div>
          </>
        )}
      </section>
      <div className={styles.fields}>{children}</div>
    </div>
  )
}
