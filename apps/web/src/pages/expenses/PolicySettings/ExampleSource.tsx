import type { AnyCountry } from '@reimbear/core'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { countryName } from '../configure/format.ts'
import styles from './PolicySheet.module.css'
import type { Example } from './policyTypes.ts'

type Source = NonNullable<Example['nightsFrom']>

/** Names a document, which opens beside the app. */
export function SourceLink({ source }: { source: Pick<Source, 'publisher' | 'title' | 'url'> }) {
  return (
    <a href={source.url} target="_blank" rel="noreferrer" title={source.title}>
      {source.publisher}
    </a>
  )
}

type ExampleSourceProps = NonNullable<Example['meals']> & { home: AnyCountry }

/** Where the amounts for meals come from, as long as they are an example and nobody saved them. */
export function ExampleSource({ country, isConverted, source, splitBy, home }: ExampleSourceProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  return (
    <p className={styles.example}>
      {t('policySettings.example.meals')}{' '}
      {country !== home && `${t('policySettings.example.otherCountry', { country: countryName(country, locale) })} `}
      {isConverted && `${t('policySettings.example.converted')} `}
      {t('policySettings.example.source')} <SourceLink source={source} />
      {splitBy && splitBy.url !== source.url && (
        <>
          , <SourceLink source={{ ...splitBy, publisher: splitBy.reference ?? splitBy.publisher }} />
        </>
      )}
    </p>
  )
}

/** Says that the amount for a night is no price. */
export function ExampleNight({ source }: { source: Example['nightsFrom'] }) {
  const { t } = useTranslation()
  return (
    <p className={styles.example}>
      {t(source ? 'policySettings.example.night' : 'policySettings.example.roundNight')}{' '}
      {source && (
        <>
          {t('policySettings.example.source')} <SourceLink source={source} />
        </>
      )}
    </p>
  )
}
