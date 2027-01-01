import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { FACT_FIELDS, type FactField } from './facts.ts'
import { ReadMark, WasRead } from './ReadMark.tsx'
import type { ReadFields } from './useReadFields.ts'

/**
 * The facts for the policy that the reading was unsure of, to be confirmed here as long as they have no field of their
 * own, under which `ReadMark` stands: otherwise nobody could answer, and the expense could not be sent.
 */
export function DoubtedFacts({ reading }: { reading: ReadFields }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const write = (name: FactField): string | null => {
    const value = reading.read?.facts?.[name]?.value
    if (value === undefined) return null
    if (value === 'flight' || value === 'train') return t(`policy.page.line.${value}`)
    if (value === 'breakfast' || value === 'lunch' || value === 'dinner') return t(`policy.page.line.${value}`)
    if (typeof value === 'object') return value.name
    return typeof value === 'number' ? String(value) : writeDay(value, locale)
  }
  return FACT_FIELDS.filter((name) => reading.doubted.includes(name)).map((name) => (
    <div key={name}>
      <WasRead field="empty" value={write(name)} lang={null} />
      <ReadMark name={name} reading={reading} value={write(name)} />
    </div>
  ))
}
