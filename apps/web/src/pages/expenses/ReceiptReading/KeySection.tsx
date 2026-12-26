import { useState } from 'react'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Badge, Button, Dialog, useToast } from '../../../components/index.ts'
import { type KeyState, type ReadingStatus, testKey } from '../../../expenses/reading/readingRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { KeyForm } from './KeyForm.tsx'
import styles from './ReceiptReading.module.css'

type KeySectionProps = {
  status: ReadingStatus
  state: KeyState
  provider: string
  /** Asks the server again where the key stands. */
  onChanged: () => Promise<void>
  /** Says where the key stands, and has no way to change it. */
  isReadOnly: boolean
}

const TONES = {
  off: 'warning',
  untested: 'warning',
  working: 'success',
  refused: 'danger',
  'no-credit': 'danger',
} as const satisfies Record<KeyState, string>

/** The key: whether it works, and the ways to add it, to test it and to replace it. */
export function KeySection({ status, state, provider, onChanged, isReadOnly }: KeySectionProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [isReplacing, setReplacing] = useState(false)
  const [isTesting, setTesting] = useState(false)

  async function test() {
    setTesting(true)
    const { error } = await testKey()
    await onChanged()
    setTesting(false)
    if (error === undefined) {
      toast.show({
        kind: 'success',
        title: t('configure.reading.key.toast.works'),
        message: t('configure.reading.key.toast.worksText'),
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
      title: t(isFirst ? 'configure.reading.key.toast.added' : 'configure.reading.key.toast.replaced'),
      message: t(isFirst ? 'configure.reading.key.toast.addedText' : 'configure.reading.key.toast.replacedText'),
    })
  }

  const title = (
    <div className={styles.status}>
      <h2 id="reading-key">{t('configure.reading.key.title')}</h2>
      <Badge tone={TONES[state]}>{t(`configure.reading.key.state.${state}`)}</Badge>
    </div>
  )
  if (isReadOnly) {
    return (
      <section className={styles.section} aria-labelledby="reading-key">
        {title}
        {state !== 'working' && <p>{t('configure.reading.key.administrators')}</p>}
        {status.keyEnd && <p>{t('configure.reading.key.stored', { end: status.keyEnd })}</p>}
      </section>
    )
  }

  // A key that the provider refuses is most often replaced. Any other one is tested.
  const isRefused = state === 'refused'
  const ways = [
    <Button key="test" variant={isRefused ? 'secondary' : 'primary'} loading={isTesting} onClick={() => void test()}>
      {t('configure.reading.key.test')}
    </Button>,
    <Button
      key="replace"
      variant={isRefused ? 'primary' : 'secondary'}
      disabled={isTesting}
      onClick={() => setReplacing(true)}
    >
      {t('configure.reading.key.replace')}
    </Button>,
  ]
  return (
    <section className={styles.section} aria-labelledby="reading-key">
      {title}
      {state === 'off' ? (
        <KeyForm action={t('configure.reading.key.add')} provider={provider} onSaved={onSaved} />
      ) : (
        <>
          {state !== 'working' && (
            <Alert
              kind={state === 'untested' ? 'warning' : 'danger'}
              title={t(`configure.reading.key.${state}.title`, { provider })}
            >
              {t(`configure.reading.key.${state}.text`, { provider })}
            </Alert>
          )}
          {status.keyEnd && <p>{t('configure.reading.key.stored', { end: status.keyEnd })}</p>}
          <div className={styles.actions}>{isRefused ? ways.toReversed() : ways}</div>
        </>
      )}
      <Dialog
        open={isReplacing}
        onClose={() => setReplacing(false)}
        title={t('configure.reading.key.replaceTitle')}
        description={t('configure.reading.key.replaceText', { provider })}
      >
        <KeyForm action={t('configure.reading.key.replace')} provider={provider} onSaved={onSaved} />
      </Dialog>
    </section>
  )
}
