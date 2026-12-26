import { formatNumber, formatPrice } from '@reimbear/core'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { OfficialOption } from '../configure/types.ts'
import styles from './MileageRates.module.css'

type Band = { upToKm: number | null; perKm: string; plus: string }

const bandsOf = ({ rule }: OfficialOption): Band[] =>
  rule.kind === 'scale' ? rule.bands : [{ upToKm: null, perKm: rule.perKm, plus: '0' }]

/** The classes that a country publishes for a vehicle. Those that change at the same kilometres share a table. */
export function OfficialRates({ vehicle, options }: { vehicle: string; options: readonly OfficialOption[] }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const nameOf = useClassName()
  const tables = Map.groupBy(options, (option) =>
    bandsOf(option)
      .map(({ upToKm }) => upToKm)
      .join(),
  )
  /** With the decimals that the country publishes: `0.370` stays so. */
  const price = (text: string) => formatPrice(text, locale, { least: text.split('.')[1]?.length ?? 0, most: 4 })
  return [...tables].map(([ends, rows]) => {
    const [first] = rows
    if (first === undefined) return null
    const bands = bandsOf(first)
    return (
      <div key={ends} className={styles.scroll}>
        <table className={styles.scale}>
          <caption>{t('configure.mileage.table.caption', { vehicle, currency: first.rule.currency })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('configure.mileage.table.class')}</th>
              {bands.map(({ upToKm }) => (
                <th key={upToKm} scope="col">
                  {upToKm !== null
                    ? t('configure.mileage.table.upTo', { km: formatNumber(upToKm, locale) })
                    : t(`configure.mileage.table.${bands.length === 1 ? 'always' : 'above'}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((option) => (
              <tr key={option.id}>
                <th scope="row">{nameOf(option)}</th>
                {bandsOf(option).map(({ upToKm, perKm, plus }) => (
                  <td key={upToKm}>
                    {price(perKm)}
                    {Number(plus) !== 0 && ` + ${price(plus)}`}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  })
}

const UNITS: Record<string, string> = { cv: 'CV', cc: 'cm³' }

/** How a country names its classes: `5-cv`, `3-cv-or-less`, `1201-to-1500-cc-or-electric`, `over-600-cc`. */
const CLASS =
  /^(?<before>over-|up-to-)?(?<n>\d+)(?:-to-(?<to>\d+))?-(?<unit>cv|cc)(?<after>-or-less|-or-more)?(?<electric>-or-electric)?$/

/** What tells one official rate from another of the same vehicle. */
function useClassName(): (option: OfficialOption) => string {
  const { t } = useTranslation()
  const locale = useLocale()
  const number = (digits: string) => formatNumber(Number(digits), locale)
  const ofVariant = (variant: string): string => {
    const { before, n = '', to, unit = '', after, electric } = CLASS.exec(variant)?.groups ?? {}
    // The server can know a class that this page does not.
    if (n === '') return variant
    const values = { n: number(n), unit: UNITS[unit] ?? unit }
    const name =
      to !== undefined
        ? t('configure.mileage.table.range', { ...values, to: number(to) })
        : before === 'over-'
          ? t('configure.mileage.table.over', values)
          : before === 'up-to-' || after === '-or-less'
            ? t('configure.mileage.table.orLess', values)
            : after === '-or-more'
              ? t('configure.mileage.table.orMore', values)
              : t('configure.mileage.table.exactly', values)
    return electric ? t('configure.mileage.table.electric', { class: name }) : name
  }
  return ({ variant, system, purpose }) => {
    const parts = [
      variant && ofVariant(variant),
      system === 'quarterly' || system === 'annual' ? t(`configure.mileage.table.${system}`) : system,
      purpose === 'reduced' && t('configure.mileage.table.reduced'),
    ].filter((part) => typeof part === 'string')
    return parts.join(', ') || t('configure.mileage.table.all')
  }
}
