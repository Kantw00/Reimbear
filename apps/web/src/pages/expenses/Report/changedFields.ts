import { formatPrice, formatPriceIn, type RegionalLocale } from '@reimbear/core'
import type { ReportExpense } from './reportData.ts'

const KINDS = ['differs-from-reading', 'doubted-by-reading', 'typed-by-hand', 'distance-changed'] as const

/**
 * A field that a person changed, confirmed or typed, with what was read or measured: null where nothing was. `sent` is
 * empty for a fact that the person took out.
 */
export type HandField = { kind: (typeof KINDS)[number]; read: string | null; sent: string }

/** The fields that are not as they were read on the receipt or measured, by name. */
export function handFields({ findings }: Pick<ReportExpense, 'findings'>): Map<string, HandField> {
  return new Map(
    KINDS.flatMap((kind) =>
      findings
        .filter((finding) => finding.kind === kind)
        .flatMap(({ detail }) => detail?.fields ?? [])
        .map(({ field, read, sent }) => [field, { kind, read, sent }] as const),
    ),
  )
}

/**
 * Writes an amount that comes as a decimal text, such as `46.50`. What was read can be in a currency that nobody knows,
 * so its decimals are those of the text.
 */
export function readAmount(text: string, currency: string | null, locale: RegionalLocale): string {
  const digits = text.split('.')[1]?.length ?? 0
  const asPrinted = { least: digits, most: digits }
  if (currency === null || !/^[A-Z]{3}$/.test(currency)) return formatPrice(text, locale, asPrinted)
  return formatPriceIn(text, currency, locale, asPrinted)
}

/** Reads taxes that come as a text, such as `2.6% 0.26, 8.1% 3.48`. The text is empty when there is none. */
export function readTaxes(text: string): { rate: number | null; amount: string }[] {
  if (text === '') return []
  return text.split(', ').map((part) => {
    const [amount = '', rate] = part.split('% ').reverse()
    return { rate: rate === undefined ? null : Math.round(Number(rate) * 100), amount }
  })
}
