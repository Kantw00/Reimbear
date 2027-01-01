import { Badge, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import en from '../../../i18n/locales/en/approvals.json' with { type: 'json' }
import styles from './Line.module.css'

type FlagsProps = {
  found: readonly { kind: string; level: 'warn' | 'block'; count?: number }[]
  /** How many the line has room for. The others are a number, whose words are there for those who ask. */
  shown?: number
}

/** The server can be newer than the page that is open. */
const isKnown = (kind: string): kind is keyof typeof en.flags => Object.hasOwn(en.flags, kind)

/** What a kind of finding is called where there is little room. */
export function useFlagWord(): (kind: string) => string {
  const { t } = useTranslation()
  return (kind) => (isKnown(kind) ? t(`approvals.flags.${kind}`) : t('expenses.parts.findings.warn'))
}

/** That a limit could not be checked, in quiet type: it is held against nobody, so it is no mark. */
export function NotChecked() {
  const { t } = useTranslation()
  return <small className={styles.unchecked}>{t('policy.approval.uncheckedLine')}</small>
}

/** What was found, in a word or two each, on the line of a list. Opening the line says more. */
export function Flags({ found, shown = 2 }: FlagsProps) {
  const wordOf = useFlagWord()
  const words = found.map(({ kind, count = 1 }) => (count > 1 ? `${wordOf(kind)} (${count})` : wordOf(kind)))
  const rest = words.slice(shown).join(', ')
  return (
    <>
      {found.slice(0, shown).map(({ kind, level }, index) => (
        <Badge key={`${kind} ${level}`} tone={level === 'block' ? 'danger' : 'warning'} className={styles.flag}>
          {words[index]}
        </Badge>
      ))}
      {rest !== '' && (
        <Badge tone="warning" className={styles.flag} title={rest}>
          <span aria-hidden="true">+{words.length - shown}</span>
          <VisuallyHidden>{rest}</VisuallyHidden>
        </Badge>
      )}
    </>
  )
}
