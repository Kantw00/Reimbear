import { type ReactNode, useEffect, useRef } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { AuthLayout } from '../../layouts/index.ts'
import { MAIN_ID } from '../../layouts/SkipLink/SkipLink.tsx'

type AuthScreenProps = {
  title: string
  intro?: ReactNode
  /** Something went well: a stamp lands beside the bear. */
  stamped?: boolean
  /**
   * The name of what the screen shows, for one whose content is replaced as a whole. The control that was pressed is then
   * gone, so the new content takes the focus. Leave it out when a field of the new content takes it.
   */
  view?: string
  /** Something small at the foot of the screen. */
  foot?: ReactNode
  children: ReactNode
}

/** A screen before sign-in: the title of the document, and the layout around the form. */
export function AuthScreen({ title, intro, stamped, view, foot, children }: AuthScreenProps) {
  const { t } = useTranslation()
  const shown = useRef(view)
  useEffect(() => {
    if (shown.current === view) return
    shown.current = view
    document.getElementById(MAIN_ID)?.focus({ preventScroll: true })
    // The screen starts again from its title, wherever the button that was pressed stands.
    document.documentElement.scrollTop = 0
  }, [view])
  return (
    <>
      <title>{t('common.documentTitle', { page: title })}</title>
      <AuthLayout title={title} intro={intro} stamped={stamped} foot={foot}>
        {children}
      </AuthLayout>
    </>
  )
}
