import { type ReactNode, useId, useState } from 'react'
import { Link } from 'react-router'
import buttonStyles from '../../../components/Button/Button.module.css'
import { classNames } from '../../../components/classNames.ts'
import { FormField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ChevronLeftIcon, ChevronRightIcon } from '../../../icons/index.ts'
import approvals from '../Approvals/Approvals.module.css'
import { TextButton } from '../configure/TextButton.tsx'
import { useEditing } from './editing.ts'
import styles from './Parts.module.css'
import { LevelLine } from './Rule.tsx'

/** A link that looks like the button beside the title. */
export function PageLink({ to, icon, children }: { to: string; icon: ReactNode; children: string }) {
  return (
    <Link to={to} className={classNames(buttonStyles.button, buttonStyles.secondary, styles.pageLink)}>
      <span className={buttonStyles.content}>
        {icon}
        {children}
      </span>
    </Link>
  )
}

/** The way back to the page that this one belongs to, first under the title as on "Approvals". */
export function BackLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={approvals.back}>
      <ChevronLeftIcon size={18} /> {children}
    </Link>
  )
}

/** A line of the sheet that opens another page, with what is in it. */
export function Leads({ to, title, children }: { to: string; title: string; children: string }) {
  return (
    <Link to={to} className={styles.leads}>
      <span>
        <strong>{title}</strong> <span>{children}</span>
      </span>
      <ChevronRightIcon size={20} />
    </Link>
  )
}

const LEVELS = ['inform', 'warn', 'block'] as const

/** What the three lines mean, which every rule of the sheet ends with. */
export function LevelKey() {
  const { t } = useTranslation()
  return (
    <ul className={styles.key}>
      {LEVELS.map((level) => (
        <li key={level}>
          <LevelLine level={level} className={styles.keyLine} />
          <p>
            <strong>{t(`configure.parts.levels.${level}`)}:</strong> {t(`policySettings.levels.short.${level}`)}
          </p>
        </li>
      ))}
    </ul>
  )
}

/** A part of the policy: its name in the margin, its rules beside it. */
export function Part({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={styles.part}>
      <h3 id={id}>
        {icon}
        {title}
      </h3>
      <div className={styles.body}>{children}</div>
    </section>
  )
}

type OwnTextProps = {
  label: string
  hint: string
  value: string
  maxLength: number
  error: string | undefined
  onChange: (value: string) => void
  /** How it reads on the sheet. */
  children: ReactNode
}

/** Text that is read like the rest of the sheet, and becomes a field when somebody wants to change it. */
export function OwnText({ label, hint, value, maxLength, error, onChange, children }: OwnTextProps) {
  const { t } = useTranslation()
  const { isReadOnly } = useEditing()
  const [isOpen, setOpen] = useState(false)
  const isEmpty = value.trim() === ''
  if (isReadOnly) return isEmpty ? <p className={styles.nothing}>{t('policySettings.nothing')}</p> : children
  if (!isOpen && error === undefined) {
    const action = t(isEmpty ? 'policySettings.write' : 'configure.parts.change')
    return (
      <div className={styles.ownText}>
        {!isEmpty && children}
        <TextButton aria-label={`${action}: ${label}`} onClick={() => setOpen(true)}>
          {action}
        </TextButton>
      </div>
    )
  }
  return (
    <div className={styles.ownText}>
      <FormField label={label} hint={hint} error={error} className={styles.ownField}>
        {(control) => (
          <textarea
            {...control}
            className={styles.area}
            rows={4}
            maxLength={maxLength}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </FormField>
      <TextButton onClick={() => setOpen(false)}>{t('policySettings.done')}</TextButton>
    </div>
  )
}
