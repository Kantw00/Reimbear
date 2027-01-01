import { formatAmount } from '@reimbear/core'
import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { PATHS } from '../../../app/paths.ts'
import { fitted } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import type { Home, ListedReport } from './load.ts'
import styles from './Owed.module.css'

type OwedProps = Pick<Home, 'owed' | 'account' | 'underWay'>

/** What the company owes the person, on honey: the one warm field of the page. */
export function Owed({ owed: { amount, currency }, account, underWay }: OwedProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { theme, mode } = useTheme()
  // Honey is the main colour of the dark theme, and the light theme has no name for it.
  const { primary, onPrimary } = theme.colors.dark
  const write = (value: number) => formatAmount(value, currency, locale)

  const submitted = underWay.filter(({ state }) => state === 'submitted')
  const later = submitted.reduce((sum, { total }) => sum + total, 0)
  const takenBack = underWay.filter(({ reversesId }) => reversesId !== null)
  if (amount === 0 && later === 0 && takenBack.length === 0) return null
  // An amount of zero is nothing to announce: the sentences say what is on its way instead.
  const isOwed = amount !== 0
  const approver = onlyApprover(submitted)
  return (
    <section
      className={styles.owed}
      data-dark={mode === 'dark' || undefined}
      aria-labelledby="owed"
      style={{ '--field': primary, '--on-field': onPrimary } as CSSProperties}
    >
      <h2 id="owed">{t('expenses.home.owed.title')}</h2>
      {isOwed && (
        <p className={styles.sum} style={fitted(write(amount))}>
          {write(amount)}
        </p>
      )}
      {(isOwed || takenBack.length > 0) && (
        <p>
          {amount > 0 && <WhereItGoes account={account} />}
          {amount < 0 && t('expenses.home.owed.less')}
          {amount === 0 && t('expenses.home.owed.nothing')}{' '}
          {takenBack.map(({ id, title, total }) => (
            <span key={id}>{t('expenses.home.owed.takenOff', { amount: write(Math.abs(total)), name: title })} </span>
          ))}
        </p>
      )}
      {later > 0 && isOwed && (
        <p className={styles.later}>
          <strong>{write(later)}</strong>{' '}
          {approver ? t('expenses.home.owed.laterBy', { name: approver }) : t('expenses.home.owed.later')}
        </p>
      )}
      {later > 0 && !isOwed && (
        <p className={styles.later}>
          {approver
            ? t('expenses.home.owed.onItsWayBy', { amount: write(later), name: approver })
            : t('expenses.home.owed.onItsWay', { amount: write(later) })}{' '}
          <WhereItGoes account={account} />
        </p>
      )}
    </section>
  )
}

/** An account that waits to be confirmed is the only one that counts: the one before it is not paid any more. */
function WhereItGoes({ account }: Pick<Home, 'account'>) {
  const { t } = useTranslation()
  if (account === null) return null
  if (account.pending) return t('expenses.home.owed.pending', { end: account.pending.ibanEnd })
  if (account.confirmed) return t('expenses.home.owed.account', { end: account.confirmed.ibanEnd })
  return (
    <>
      {t(account.held ? 'expenses.home.owed.held' : 'expenses.home.owed.noAccount')}{' '}
      <Link to={PATHS.account}>{t('expenses.home.owed.addAccount')}</Link>
    </>
  )
}

/** The one person who has all of what was sent. */
function onlyApprover(submitted: readonly ListedReport[]): string | null {
  const holders = new Set(submitted.map(({ waitingFor = [] }) => waitingFor.join('\n')))
  const [name] = holders
  return holders.size === 1 && name && !name.includes('\n') ? name : null
}
