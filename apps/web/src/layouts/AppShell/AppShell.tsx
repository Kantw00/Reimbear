import { formatNumber } from '@reimbear/core'
import { type ReactNode, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, matchPath, useLocation } from 'react-router'
import { Avatar } from '../../components/Avatar/Avatar.tsx'
import { classNames } from '../../components/classNames.ts'
import { useModal } from '../../components/Dialog/useModal.ts'
import { Menu, type MenuItem } from '../../components/Menu/Menu.tsx'
import { useCoveredEdge } from '../../components/useCoveredEdge.ts'
import { VisuallyHidden } from '../../components/VisuallyHidden/VisuallyHidden.tsx'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import { LanguageSwitch } from '../../i18n/LanguageSwitch.tsx'
import { CloseIcon, MenuIcon } from '../../icons/index.ts'
import { Logo } from '../../theme/Logo.tsx'
import { useTheme } from '../../theme/ThemeProvider.tsx'
import { ThemeSwitch } from '../../theme/ThemeSwitch.tsx'
import { MAIN_ID, SkipLink } from '../SkipLink/SkipLink.tsx'
import styles from './AppShell.module.css'
import { useBannerHasRoom, useIsWide } from './useIsWide.ts'

export type NavigationItem = {
  /** The address of the page. */
  to: string
  /** The addresses that it takes for one thing, such as `/expenses/:id`: its entry stays marked there. */
  also?: string | undefined
  label: string
  icon: ReactNode
  /** How much waits for the person there. Zero and null are not shown. */
  waiting?: number | null
}

type AppShellProps = {
  /** The pages of the app that this person can open. */
  navigation: NavigationItem[]
  /** The place of the company switcher, for a person who belongs to more than one company. */
  companySwitcher?: ReactNode
  /** The place of the bell, which says how many notices are unread and opens them. */
  notices?: ReactNode
  /** The person who is signed in, and what their menu offers, such as "Sign out". */
  account: { name: string; items: MenuItem[] }
  /** The page. */
  children: ReactNode
}

/** Whether the person is on this page, or on one below it. The home page has none below. */
function isAt({ to, also }: NavigationItem, pathname: string): boolean {
  const isOn = (path: string, end: boolean) => matchPath({ path, end }, pathname) !== null
  return isOn(to, to === '/') || (also !== undefined && isOn(also, true))
}

/**
 * The frame of every screen after sign-in: a banner with the logo, the company, the language and appearance switches,
 * the notices and the account menu; the navigation beside the page; and the page itself as the main part. Under
 * 1024 px the banner has no room for the switches, which stand below the navigation. Under 720 px the navigation, the
 * company and the switches wait in a drawer that the menu button opens.
 */
export function AppShell({ navigation, companySwitcher, notices, account, children }: AppShellProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { theme } = useTheme()
  const { pathname } = useLocation()
  const wide = useIsWide()
  const bannerHasRoom = useBannerHasRoom()
  const [drawerOpen, setDrawerOpen] = useState(false)
  // The banner stays at the top of the screen: the page keeps its height clear when it scrolls to a control.
  const banner = useRef<HTMLElement>(null)
  useCoveredEdge('top', banner)
  // A screen that becomes wide has no drawer: it must not come back open when the screen narrows again.
  if (wide && drawerOpen) setDrawerOpen(false)

  // In the drawer, choosing a page also closes the drawer.
  const links = (onChoose: () => void = () => {}) => (
    <nav aria-label={t('shell.navigation')} className={styles.navigation}>
      <ul className={styles.links}>
        {navigation.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              aria-current={isAt(item, pathname) ? 'page' : undefined}
              className={classNames(styles.link)}
              onClick={onChoose}
            >
              {item.icon}
              {item.label}
              {item.waiting ? (
                <>
                  {' '}
                  <span className={styles.waiting}>
                    {formatNumber(item.waiting, locale)} <VisuallyHidden>{t('shell.waiting')}</VisuallyHidden>
                  </span>
                </>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )

  return (
    <div className={styles.shell}>
      <SkipLink />
      <header ref={banner} className={styles.header}>
        {!wide && (
          <button
            type="button"
            className={styles.menuButton}
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <MenuIcon />
            <VisuallyHidden>{t('shell.openMenu')}</VisuallyHidden>
          </button>
        )}
        <Link to="/" className={styles.home} aria-label={t('shell.home', { name: theme.name })}>
          <Logo alt="" className={styles.logo} />
        </Link>
        {wide && companySwitcher && <div className={styles.company}>{companySwitcher}</div>}
        <div className={styles.tools}>
          {bannerHasRoom && (
            <>
              <LanguageSwitch />
              <ThemeSwitch compact />
            </>
          )}
          {notices && <div className={styles.notices}>{notices}</div>}
          <Menu
            align="end"
            label={t('shell.account', { name: account.name })}
            items={account.items}
            button={
              <>
                <Avatar name={account.name} size="small" decorative />
                <span className={styles.accountName}>{account.name}</span>
              </>
            }
          />
        </div>
      </header>
      {wide && (
        <div className={styles.rail}>
          {links()}
          {!bannerHasRoom && (
            <section aria-label={t('shell.preferences')} className={styles.railTools}>
              <LanguageSwitch />
              <ThemeSwitch compact />
            </section>
          )}
        </div>
      )}
      <main id={MAIN_ID} tabIndex={-1} className={styles.main}>
        {children}
      </main>
      {!wide &&
        drawerOpen &&
        createPortal(
          <Drawer onClose={() => setDrawerOpen(false)} companySwitcher={companySwitcher}>
            {links(() => setDrawerOpen(false))}
          </Drawer>,
          document.body,
        )}
    </div>
  )
}

type DrawerProps = { onClose: () => void; companySwitcher: ReactNode; children: ReactNode }

/** What the banner has no room for on a narrow screen, in a panel that slides in from the side. */
function Drawer({ onClose, companySwitcher, children }: DrawerProps) {
  const { t } = useTranslation()
  const drawer = useRef<HTMLDivElement>(null)
  const { onKeyDown } = useModal(drawer, onClose)
  return (
    <div className={styles.backdrop}>
      {/* A press beside the drawer closes it. The close button does the same for the keyboard. */}
      <div className={styles.veil} onClick={onClose} aria-hidden="true" />
      {/* No `aria-modal`: `useModal` sets the rest of the page aside, and says why that attribute would be wrong. */}
      <div
        ref={drawer}
        role="dialog"
        aria-label={t('shell.menu')}
        tabIndex={-1}
        className={styles.drawer}
        onKeyDown={onKeyDown}
      >
        <button type="button" className={styles.menuButton} onClick={onClose}>
          <CloseIcon />
          <VisuallyHidden>{t('shell.closeMenu')}</VisuallyHidden>
        </button>
        {companySwitcher && <div className={styles.company}>{companySwitcher}</div>}
        {children}
        <div className={styles.drawerTools}>
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </div>
    </div>
  )
}
