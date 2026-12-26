import { api } from '../../api/client.ts'
import { useErrorText } from '../../api/errors.ts'
import { useApi } from '../../api/useApi.ts'
import { Alert } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './about.module.css'

/** The build puts this file beside the page of the app: it is no address of the router. */
const NOTICES = '/THIRD-PARTY-NOTICES.txt'

/**
 * What runs here: Reimbear, whatever name and look the company gave it. Its licence gives everyone who uses it the
 * source code of the version that runs, whose address the server knows.
 */
export function AboutReimbear() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { data, code } = useApi(() => api.GET('/api/about'), [])
  return (
    <div className={styles.about}>
      <p>{t('about.text', { name: data === null ? 'Reimbear' : `Reimbear ${data.version}` })}</p>
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      <ul className={styles.links}>
        {data !== null && (
          <li>
            <a href={data.sourceUrl} target="_blank" rel="noreferrer">
              {t('about.source')}
            </a>
          </li>
        )}
        <li>
          <a href={NOTICES} target="_blank" rel="noreferrer">
            {t('about.notices')}
          </a>
        </li>
      </ul>
    </div>
  )
}
