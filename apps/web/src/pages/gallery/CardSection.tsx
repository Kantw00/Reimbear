import { Button, Card } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './CardSection.module.css'
import { Example, Section } from './Section.tsx'

// A sample amount, as the server will format it.
const AMOUNT = 'CHF 371.50'

export function CardSection() {
  const { t } = useTranslation()
  return (
    <Section name="Card">
      <Example label={t('gallery.state.withTitle')} stretch>
        <Card title={t('gallery.sample.ssoTitle')} titleLevel={3}>
          <p>{t('gallery.sample.ssoText')}</p>
          <Button variant="secondary" className={styles.action}>
            {t('gallery.sample.ssoAction')}
          </Button>
        </Card>
      </Example>
      <Example label={t('gallery.state.withoutTitle')} stretch>
        <Card className={styles.tight}>
          <p className={styles.caption}>{t('gallery.sample.youGetBack')}</p>
          <p className={styles.amount}>{AMOUNT}</p>
        </Card>
      </Example>
    </Section>
  )
}
