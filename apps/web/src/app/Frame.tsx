import type { AnyCountry, DistanceUnit, Permission, TimeZone } from '@reimbear/core'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { api, onRefusal } from '../api/client.ts'
import { useCompany } from '../api/company.tsx'
import { zoneOf } from '../api/companyTime.ts'
import { codeOf, useErrorText } from '../api/errors.ts'
import { useSession } from '../api/session.tsx'
import { Alert, Select, Spinner, useToast } from '../components/index.ts'
import { useTranslation } from '../i18n/index.ts'
import { AskCompanyAgain, CompanyCountry, CompanyDistanceUnit, CompanyTimeZone } from '../i18n/locale.ts'
import type common from '../i18n/locales/en/common.json'
import {
  AccountIcon,
  ActivityIcon,
  ApproveIcon,
  BankIcon,
  BookIcon,
  CategoryIcon,
  CompanyIcon,
  ExportIcon,
  MileageIcon,
  PeopleIcon,
  PhotoIcon,
  ReceiptIcon,
  RulesIcon,
  SearchIcon,
  SecurityIcon,
  ShowIcon,
  SignOutIcon,
} from '../icons/index.ts'
import { AppShell } from '../layouts/index.ts'
import { NoAnswer } from '../pages/Unreachable.tsx'
import { isOpenTo } from './Allowed.tsx'
import { EXPENSE_NEEDS, EXPENSE_PATHS } from './expense-paths.ts'
import styles from './Frame.module.css'
import { signInAgain } from './guards.tsx'
import { PATHS } from './paths.ts'
import { Bell } from './slots/Bell.tsx'
import { useApprovalsWaiting } from './slots/useApprovalsWaiting.ts'
import { useReviewWaiting } from './slots/useReviewWaiting.ts'

type MenuPage = { to: string; also?: string; name: PageName; icon: ReactNode; needs: readonly Permission[] }
type PageName = keyof typeof common.shell.pages

const expensePage = (name: PageName & keyof typeof EXPENSE_PATHS, icon: ReactNode): MenuPage => ({
  to: EXPENSE_PATHS[name],
  name,
  icon,
  needs: EXPENSE_NEEDS[name],
})

/**
 * The pages of the menu, with what a person must be allowed to do to see each. What a role is for comes first, then
 * what everyone does.
 */
const PAGES: readonly MenuPage[] = [
  expensePage('approvals', <ApproveIcon />),
  expensePage('review', <SearchIcon />),
  expensePage('exports', <ExportIcon />),
  expensePage('payments', <BankIcon />),
  { to: PATHS.members, name: 'members', icon: <PeopleIcon />, needs: ['member.manage'] },
  expensePage('people', <PeopleIcon />),
  expensePage('categories', <CategoryIcon />),
  expensePage('rules', <RulesIcon />),
  expensePage('accounting', <BookIcon />),
  expensePage('mileageRates', <MileageIcon />),
  expensePage('reading', <PhotoIcon />),
  expensePage('look', <ShowIcon />),
  { to: PATHS.companySettings, name: 'company', icon: <CompanyIcon />, needs: ['settings.manage'] },
  { to: PATHS.ssoSettings, name: 'sso', icon: <SecurityIcon />, needs: ['settings.manage'] },
  { to: PATHS.activity, name: 'activity', icon: <ActivityIcon />, needs: ['audit.read'] },
  expensePage('home', <ReceiptIcon />),
  // With its first save, an expense gets an address of its own.
  { ...expensePage('newExpense', <PhotoIcon />), also: EXPENSE_PATHS.expense },
  { ...expensePage('mileage', <MileageIcon />), also: EXPENSE_PATHS.trip },
  expensePage('policy', <BookIcon />),
  { to: PATHS.account, name: 'account', icon: <AccountIcon />, needs: [] },
]

/** The refusals that close a whole company to a session. Another sign-in opens it. */
const CLOSED = [
  'SSO_REQUIRED',
  'SSO_SESSION_OTHER_COMPANY',
  'EMERGENCY_SESSION_EXPIRED',
  'EMERGENCY_SESSION_OTHER_COMPANY',
]

type Answer = {
  companyId: string
  /** Where the company is, which decides how everything is written. Null while it is closed. */
  country: AnyCountry | null
  /** The one that decides what day it is there. Null together with the country. */
  timeZone: TimeZone | null
  /** What its distances are shown in. */
  distanceUnit: DistanceUnit
  /** The code that keeps the company closed, or null when it is open. */
  refusal: string | null
}

type Entry = Omit<Answer, 'companyId'> & {
  /** Asks the company again. */
  retry: () => Promise<void>
}

/**
 * Whether the session opens a company: null until the company has answered. Only a good answer opens it. A company can
 * also close later, when an administrator changes how people sign in: any request can tell.
 */
function useEntry(companyId: string | null, review: () => Promise<void>): Entry | null {
  const [entry, setEntry] = useState<Answer | null>(null)
  /** The company on screen, for an answer that comes after the person went to another one. */
  const shown = useRef<string | null>(null)

  const ask = useCallback(async () => {
    if (companyId === null) return
    const { data, error } = await api.GET('/api/companies/current')
    const refusal = error ? codeOf(error) : null
    // The person is probably no longer a member. The list tells, and then another company takes the place of this one.
    if (refusal === 'NOT_FOUND') await review()
    if (shown.current !== companyId) return
    const country = data?.country ?? null
    setEntry({
      companyId,
      country,
      timeZone: data && country ? zoneOf(data) : null,
      distanceUnit: data?.distanceUnit ?? 'km',
      refusal,
    })
  }, [companyId, review])

  useEffect(() => {
    shown.current = companyId
    const stop = onRefusal((refusal) => {
      if (companyId !== null && refusal.companyId === companyId && CLOSED.includes(refusal.code)) {
        setEntry({ companyId, country: null, timeZone: null, distanceUnit: 'km', refusal: refusal.code })
      }
    })
    void ask()
    return () => {
      shown.current = null
      stop()
    }
  }, [companyId, ask])
  return entry !== null && entry.companyId === companyId ? { ...entry, retry: ask } : null
}

/**
 * A link of an email or of a notice names its company, as `?company=`. This tab opens that company when the person is
 * one of its members, and the address forgets it, so that the company can be changed afterwards. Gives whether that is
 * still to be done: the page waits, since it would ask the wrong company.
 */
function useCompanyOfLink(): boolean {
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const { loading, companies, choose } = useCompany()
  const query = new URLSearchParams(search)
  const named = query.get('company')
  query.delete('company')
  const rest = query.toString()

  useEffect(() => {
    if (named === null || loading) return
    if (companies.some(({ id }) => id === named)) choose(named)
    void navigate({ pathname, search: rest, hash }, { replace: true })
  }, [named, loading, companies, choose, navigate, pathname, rest, hash])
  return named !== null
}

/** The frame of the pages after sign-in, for the person and the company of this tab. */
export function Frame() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const navigate = useNavigate()
  const { user, refresh } = useSession()
  const { loading, companies, current, choose, review } = useCompany()
  const isMoving = useCompanyOfLink()
  const entry = useEntry(isMoving ? null : (current?.id ?? null), review)
  /** How much waits for the person on a page, which the menu shows beside its name. */
  const waiting: Partial<Record<PageName, number | null>> = {
    approvals: useApprovalsWaiting(),
    review: useReviewWaiting(),
  }
  if (user === null) return null

  const roles = current?.roles ?? []

  async function signOut() {
    const { error } = await api.POST('/api/session/sign-out')
    // A session that was already over is what the person asked for.
    if (!error || codeOf(error) === 'UNAUTHENTICATED') await refresh()
    else toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
  }

  function page() {
    if (loading || isMoving || (current && !entry)) return <Spinner />
    if (current && entry?.refusal) {
      if (CLOSED.includes(entry.refusal)) return <ClosedCompany name={current.name} code={entry.refusal} />
      return <NoAnswer code={entry.refusal} onRetry={entry.retry} />
    }
    // Another company is another page: nothing of the first one stays.
    const shown = <Outlet key={current?.id} />
    return entry ? <AskCompanyAgain value={entry.retry}>{shown}</AskCompanyAgain> : shown
  }

  return (
    <CompanyCountry value={entry?.country ?? null}>
      <CompanyTimeZone value={entry?.timeZone ?? null}>
        <CompanyDistanceUnit value={entry?.distanceUnit ?? 'km'}>
          <AppShell
            navigation={PAGES.filter(({ needs }) => isOpenTo(roles, needs)).map(({ to, also, name, icon }) => ({
              ...{ to, also },
              label: t(`shell.pages.${name}`),
              icon,
              waiting: waiting[name] ?? null,
            }))}
            companySwitcher={
              companies.length > 1 && (
                <Select
                  label={t('shell.company')}
                  hideLabel
                  className={styles.company}
                  value={current?.id}
                  onChange={(event) => choose(event.target.value)}
                >
                  {companies.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              )
            }
            notices={<Bell />}
            account={{
              name: user.name,
              items: [
                {
                  id: 'account',
                  label: t('shell.pages.account'),
                  icon: <AccountIcon />,
                  onSelect: () => navigate(PATHS.account),
                },
                { id: 'sign-out', label: t('shell.signOut'), icon: <SignOutIcon />, onSelect: () => void signOut() },
              ],
            }}
          >
            {page()}
          </AppShell>
        </CompanyDistanceUnit>
      </CompanyTimeZone>
    </CompanyCountry>
  )
}

/** In place of the page, for a company that this session does not open. The person stays signed in for the others. */
function ClosedCompany({ name, code }: { name: string; code: string }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { pathname, search } = useLocation()
  return (
    <div className={styles.closed}>
      <title>{t('common.documentTitle', { page: name })}</title>
      <h1>{name}</h1>
      <Alert kind="warning">
        <p>{errorText(code)}</p>
        <Link to={signInAgain(pathname + search)}>{t('shell.signInAgain')}</Link>
      </Alert>
    </div>
  )
}
