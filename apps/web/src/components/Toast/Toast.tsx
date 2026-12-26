import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from '../../i18n/index.ts'
import { ApproveIcon, CloseIcon, InfoIcon, RefuseIcon, WarningIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import { OVER_MODAL } from '../Dialog/useModal.ts'
import { useCoveredEdge } from '../useCoveredEdge.ts'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Toast.module.css'

const ICONS = { info: InfoIcon, success: ApproveIcon, warning: WarningIcon, danger: RefuseIcon }

type Kind = keyof typeof ICONS

export type ToastOptions = {
  kind?: Kind
  /** A few words in bold above the message. */
  title?: string
  /** What happened and, if something is to be done, what. */
  message: string
}

type Toast = ToastOptions & { id: string; kind: Kind }

type ToastApi = {
  /** Shows a message and announces it to screen readers. Returns its identifier. */
  show: (toast: ToastOptions) => string
  dismiss: (id: string) => void
}

/** Information and good news leave by themselves. A warning or an error stays until it is dismissed. */
const STAY = 6000
/** An announcement is taken away once screen readers have picked it up, so that it is not read again later. */
const ANNOUNCED = 1000

const ToastContext = createContext<ToastApi | undefined>(undefined)

const interrupts = (kind: Kind) => kind === 'warning' || kind === 'danger'

/**
 * Holds the region where short messages about what just happened appear, at the edge of the screen. The region is on
 * the page from the start, with two places that screen readers watch: one that waits for them to finish speaking,
 * and one that interrupts, for warnings and errors. Put it once around the app, and call `useToast().show()`.
 *
 * The region is a child of the body of its own, beside the app and above dialogs: a dialog sets the app aside, and a
 * message that it raises still has to be seen, announced and dismissed.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const prefix = useId()
  const count = useRef(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [announced, setAnnounced] = useState<Toast[]>([])
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  // Messages float over the lower edge of the screen: the page keeps their height clear when it scrolls to a control.
  const region = useRef<HTMLElement>(null)
  useCoveredEdge('bottom', region, toasts.length > 0)

  // Nothing is left waiting when the region goes.
  useEffect(() => {
    const waiting = timers.current
    return () => {
      for (const timer of waiting) clearTimeout(timer)
    }
  }, [])

  const dismiss = useCallback((id: string) => setToasts((all) => all.filter((toast) => toast.id !== id)), [])
  const show = useCallback(
    ({ kind = 'info', ...options }: ToastOptions) => {
      count.current += 1
      const toast = { ...options, kind, id: `${prefix}${count.current}` }
      setToasts((all) => [...all, toast])
      setAnnounced((all) => [...all, toast])
      const timer = setTimeout(() => {
        timers.current.delete(timer)
        setAnnounced((all) => all.filter((other) => other !== toast))
      }, ANNOUNCED)
      timers.current.add(timer)
      return toast.id
    },
    [prefix],
  )
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss])

  const announcement = (toast: Toast) => (
    <div key={toast.id}>
      <p>{t(`alert.${toast.kind}`)}</p>
      {toast.title && <p>{toast.title}</p>}
      <p>{toast.message}</p>
    </div>
  )

  return (
    <ToastContext value={api}>
      {children}
      {createPortal(
        <section ref={region} aria-label={t('toast.region')} className={styles.region} {...{ [OVER_MODAL]: '' }}>
          {toasts.length > 0 && (
            <ol className={styles.list}>
              {toasts.map((toast) => (
                <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
              ))}
            </ol>
          )}
          <div role="status" className={styles.announcer}>
            {announced.filter((toast) => !interrupts(toast.kind)).map(announcement)}
          </div>
          <div role="alert" className={styles.announcer}>
            {announced.filter((toast) => interrupts(toast.kind)).map(announcement)}
          </div>
        </section>,
        document.body,
      )}
    </ToastContext>
  )
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const { t } = useTranslation()
  // The pointer and the focus each hold the message back: a person who is reading it or reaching for its button
  // has all the time they need.
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  const leaves = !interrupts(toast.kind) && !pointed && !focused
  const Icon = ICONS[toast.kind]

  useEffect(() => {
    if (!leaves) return
    const timer = setTimeout(() => onDismiss(toast.id), STAY)
    return () => clearTimeout(timer)
  }, [leaves, onDismiss, toast.id])

  return (
    <li
      className={classNames(styles.toast, styles[toast.kind])}
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <Icon className={styles.icon} />
      <div className={styles.body}>
        <VisuallyHidden>{t(`alert.${toast.kind}`)}</VisuallyHidden>
        {toast.title && <strong className={styles.title}>{toast.title}</strong>}
        <p>{toast.message}</p>
      </div>
      <button type="button" className={styles.dismiss} onClick={() => onDismiss(toast.id)}>
        <CloseIcon size={20} />
        <VisuallyHidden>{t('toast.dismiss')}</VisuallyHidden>
      </button>
    </li>
  )
}

/** Shows short messages in the toast region. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (api === undefined) throw new Error('useToast needs a ToastProvider above it')
  return api
}
