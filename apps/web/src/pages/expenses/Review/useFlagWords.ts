import { unitOf } from '@reimbear/core'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import english from '../../../i18n/locales/en/accounting.json' with { type: 'json' }
import type accounting from '../../../i18n/locales/en/accounting.json'
import type { Expense } from './reviewData.ts'
import { writeRead } from './writeRead.ts'

type Words = typeof accounting.review
type Flag = keyof Words['flags']
type Field = keyof Words['fields']

const isFlag = (kind: string): kind is Flag => Object.hasOwn(english.review.flags, kind)
const isField = (name: string): name is Field => Object.hasOwn(english.review.fields, name)

/** What is to check about an expense, in the few words that a line has room for. The details say more. */
export function useFlagWords(): (expense: Expense) => string {
  const { t } = useTranslation()
  const locale = useLocale()
  return ({ findings, doubts, trip }) => {
    const unit = trip ? unitOf(trip) : 'km'
    const words = findings.map(({ kind, detail }) => {
      // The server can be newer than the page that is open.
      const flag = t(isFlag(kind) ? `accounting.review.flags.${kind}` : 'accounting.review.flags.other')
      const fields = (detail?.fields ?? []).map(({ field, read, sent }) => {
        const name = isField(field) ? t(`accounting.review.fields.${field}`, { currency: '' }) : field
        if (kind === 'doubted-by-reading') return name
        const now = writeRead(field, sent, locale, unit)
        return read === null || read === ''
          ? `${name} ${now}`
          : t('accounting.review.changedFrom', { field: name, sent: now, read: writeRead(field, read, locale, unit) })
      })
      return fields.length === 0 ? flag : `${flag}: ${fields.join(', ')}`
    })
    if (doubts.length > 0 && !findings.some(({ kind }) => kind === 'doubted-by-reading')) {
      words.push(t('accounting.review.flags.unsure'))
    }
    return words.join(' · ')
  }
}
