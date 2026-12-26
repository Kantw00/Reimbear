import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Dialog, useToast } from '../../../components/index.ts'
import {
  type MapsStatus,
  readMaps,
  removeMapsKey,
  saveMapsKey,
  TRIP_DISTANCE,
  testMapsKey,
} from '../../../expenses/maps/mapsRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { focusSection, Section } from '../configure/ConfigurePage.tsx'
import { KeySection } from '../configure/key/KeySection.tsx'
import styles from './TripDistance.module.css'

const REQUESTS = { save: saveMapsKey, test: testMapsKey, untested: 'MAPS_DOWN' }

/** Where a key is made. */
const ACCOUNT = 'https://myprojects.geoapify.com'
/** What the provider gives for nothing: https://www.geoapify.com/pricing/ */
const FREE_REQUESTS = 3_000
/** A trip takes about thirteen: the addresses while they are typed, and the way. */
const TRIPS = 230

/** The key that addresses are found and distances measured with, for whoever manages the settings of the company. */
export function TripDistance() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { hash } = useLocation()
  const { data: status, code, reload } = useApi(readMaps, [])

  // The page of a trip leads here, to a part that is on the page only once its state is known.
  const isLedHere = hash === `#${TRIP_DISTANCE}` && status !== null
  useEffect(() => {
    if (isLedHere) focusSection(TRIP_DISTANCE)
  }, [isLedHere])

  const title = t('configure.maps.key.title')
  if (status === null) {
    if (code === null) return null
    return (
      <Section id={TRIP_DISTANCE} title={title}>
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" onClick={() => void reload()}>
            {t('configure.parts.retry')}
          </Button>
        </Alert>
      </Section>
    )
  }
  const { provider } = status
  if (status.keyOf === 'installation') {
    return (
      <Section id={TRIP_DISTANCE} title={title}>
        <p>{t(`configure.maps.installation.${status.on ? 'on' : 'off'}`, { provider })}</p>
      </Section>
    )
  }
  return <OwnKey status={status} onChanged={reload} />
}

function OwnKey({ status, onChanged }: { status: MapsStatus; onChanged: () => Promise<void> }) {
  const { t } = useTranslation()
  const [isRemoving, setRemoving] = useState(false)
  const { provider, state = 'off', keyEnd, requestsToday = 0 } = status
  const sent = t('configure.maps.sent.text')
  const cost = (
    <div>
      <dt>{t('configure.maps.cost.title')}</dt>
      <dd>{t('configure.maps.cost.text', { provider, requests: FREE_REQUESTS, trips: TRIPS })}</dd>
      {state !== 'off' && <dd>{t('configure.maps.today', { count: requestsToday })}</dd>}
    </div>
  )
  return (
    <>
      <KeySection
        id={TRIP_DISTANCE}
        area="maps"
        state={state}
        keyEnd={keyEnd}
        provider={provider}
        requests={REQUESTS}
        leaves={<p>{sent}</p>}
        onChanged={onChanged}
        intro={
          <>
            <p className={styles.intro}>{t('configure.maps.intro', { provider })}</p>
            {state === 'off' && (
              <>
                <Steps provider={provider} />
                <dl className={styles.facts}>{cost}</dl>
              </>
            )}
          </>
        }
        more={
          <Button variant="quiet" onClick={() => setRemoving(true)}>
            {t('configure.maps.remove.button')}
          </Button>
        }
      >
        {/* Before there is a key, the same stands around its field. */}
        {state !== 'off' && (
          <dl className={styles.facts}>
            {cost}
            <div>
              <dt>{t('configure.maps.sent.title')}</dt>
              <dd>{sent}</dd>
            </div>
            <div>
              <dt>{t('configure.maps.protect.title')}</dt>
              <dd>{t('configure.maps.protect.text', { provider })}</dd>
            </div>
          </dl>
        )}
      </KeySection>
      {isRemoving && <RemoveDialog onClose={() => setRemoving(false)} onChanged={onChanged} />}
    </>
  )
}

function Steps({ provider }: { provider: string }) {
  const { t } = useTranslation()
  return (
    <div className={styles.steps}>
      <h3>{t('configure.maps.steps.title')}</h3>
      <ol>
        <li>
          {t('configure.maps.steps.account')}{' '}
          <a href={ACCOUNT} target="_blank" rel="noreferrer">
            {new URL(ACCOUNT).hostname}
          </a>
        </li>
        <li>{t('configure.maps.steps.project')}</li>
        <li>{t('configure.maps.steps.copy')}</li>
        <li>{t('configure.maps.steps.paste')}</li>
      </ol>
      <p>{t('configure.maps.protect.text', { provider })}</p>
    </div>
  )
}

function RemoveDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [isBusy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setCode(null)
    const { error } = await removeMapsKey()
    if (error !== undefined) {
      setBusy(false)
      return setCode(codeOf(error))
    }
    onClose()
    await onChanged()
    // The button that was pressed has left the page.
    focusSection(TRIP_DISTANCE)
    toast.show({
      kind: 'success',
      title: t('configure.maps.remove.done'),
      message: t('configure.maps.remove.doneText'),
    })
  }

  return (
    <Dialog
      open
      busy={isBusy}
      onClose={onClose}
      title={t('configure.maps.remove.title')}
      description={t('configure.maps.remove.text')}
      actions={
        <>
          <Button variant="secondary" disabled={isBusy} onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button variant="danger" loading={isBusy} onClick={() => void remove()}>
            {t('configure.maps.remove.button')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}
