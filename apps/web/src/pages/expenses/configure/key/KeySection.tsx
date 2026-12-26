import { type ReactNode, useState } from 'react'
import { codeOf, useErrorText } from '../../../../api/errors.ts'
import { Alert, Badge, Button, Dialog, useToast } from '../../../../components/index.ts'
import { useTranslation } from '../../../../i18n/index.ts'
import type { KeyArea, KeyRequests, KeyState } from './area.ts'
import { KeyForm } from './KeyForm.tsx'
import styles from './key.module.css'

type KeySectionProps = {
  /** The id of its title. */
  id: string
  area: KeyArea
  state: KeyState
  /** The last characters of the key. */
  keyEnd: string | null | undefined
  provider: string
  requests: KeyRequests
  /** What leaves the server once the key is there. */
  leaves: ReactNode
  /** Asks the server again where the key stands. */
  onChanged: () => Promise<void>
  /** For whoever cannot change the key: who can, said while it does not work. */
  readOnly?: string | undefined
  /** What to know before the key is entered, under the title. */
  intro?: ReactNode
  /** One more way to change a key that is there. */
  more?: ReactNode
  /** What else there is to know, at the end. */
  children?: ReactNode
}

const TONES = {
  off: 'warning',
  untested: 'warning',
  working: 'success',
  refused: 'danger',
  'no-credit': 'danger',
} as const satisfies Record<KeyState, string>

/** A key: whether it works, and the ways to add it, to test it and to replace it. */
export function KeySection(props: KeySectionProps) {
  const { id, area, state, keyEnd, provider, requests, leaves, onChanged, readOnly, intro, more, children } = props
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [isReplacing, setReplacing] = useState(false)
  const [isTesting, setTesting] = useState(false)

  async function test() {
    setTesting(true)
    const { error } = await requests.test()
    await onChanged()
    setTesting(false)
    if (error === undefined) {
      toast.show({
        kind: 'success',
        title: t('configure.key.toast.works'),
        message: t(`configure.${area}.key.works`),
      })
    } else toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
  }

  async function onSaved(isTested: boolean) {
    const isFirst = state === 'off'
    await onChanged()
    setReplacing(false)
    // What the page then says of a key that could not be tested is enough.
    if (!isTested) return
    toast.show({
      kind: 'success',
      title: t(isFirst ? 'configure.key.toast.added' : 'configure.key.toast.replaced'),
      message: t(isFirst ? `configure.${area}.key.added` : 'configure.key.toast.replacedText'),
    })
  }

  const title = (
    <div className={styles.status}>
      {/* It can take the focus: a link leads to it, or the control that had the focus has left the page. */}
      <h2 id={id} tabIndex={-1}>
        {t(`configure.${area}.key.title`)}
      </h2>
      <Badge tone={TONES[state]}>
        {state === 'off' ? t(`configure.${area}.key.off`) : t(`configure.key.state.${state}`)}
      </Badge>
    </div>
  )
  if (readOnly !== undefined) {
    return (
      <section className={styles.section} aria-labelledby={id}>
        {title}
        {state !== 'working' && <p>{readOnly}</p>}
        {keyEnd && <p>{t('configure.key.stored', { end: keyEnd })}</p>}
      </section>
    )
  }

  /** What is wrong with a key that is there, and what to do. */
  const problems = {
    untested: { title: t('configure.key.untested', { provider }), text: t(`configure.${area}.key.untested`) },
    refused: {
      title: t('configure.key.refused', { provider }),
      text: t(`configure.${area}.key.refused`, { provider }),
    },
    'no-credit': {
      title: t('configure.reading.key.no-credit.title', { provider }),
      text: t('configure.reading.key.no-credit.text', { provider }),
    },
  }
  const problem = state === 'off' || state === 'working' ? null : problems[state]

  // A key that the provider refuses is most often replaced. Any other one is tested.
  const isRefused = state === 'refused'
  const ways = [
    <Button key="test" variant={isRefused ? 'secondary' : 'primary'} loading={isTesting} onClick={() => void test()}>
      {t('configure.key.test')}
    </Button>,
    <Button
      key="replace"
      variant={isRefused ? 'primary' : 'secondary'}
      disabled={isTesting}
      onClick={() => setReplacing(true)}
    >
      {t('configure.key.replace')}
    </Button>,
  ]
  const form = (action: string) => <KeyForm {...{ area, action, provider, requests, onSaved }}>{leaves}</KeyForm>
  return (
    <section className={styles.section} aria-labelledby={id}>
      {title}
      {intro}
      {state === 'off' ? (
        form(t(`configure.${area}.key.add`))
      ) : (
        <>
          {problem && (
            <Alert kind={state === 'untested' ? 'warning' : 'danger'} title={problem.title}>
              {problem.text}
            </Alert>
          )}
          {keyEnd && <p>{t('configure.key.stored', { end: keyEnd })}</p>}
          <div className={styles.actions}>
            {isRefused ? ways.toReversed() : ways}
            {more}
          </div>
        </>
      )}
      {children}
      <Dialog
        open={isReplacing}
        onClose={() => setReplacing(false)}
        title={t('configure.key.replaceTitle')}
        description={t('configure.key.replaceText', { provider })}
      >
        {form(t('configure.key.replace'))}
      </Dialog>
    </section>
  )
}
