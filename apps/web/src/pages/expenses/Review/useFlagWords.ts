import { unitOf } from '@reimbear/core'
import { useFactWords } from '../../../expenses/policy/useFactWords.ts'
import { useFlagWithAmount } from '../../../expenses/policy/useFound.ts'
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
export function useFlagWords(): (expense: Expense, currency: string) => string {
  const { t } = useTranslation()
  const withAmount = useFlagWithAmount()
  const facts = useFactWords()
  const locale = useLocale()
  return ({ findings, doubts, trip }, currency) => {
    const unit = trip ? unitOf(trip) : 'km'
    const words = findings.map((finding) => {
      const { kind, detail } = finding
      // The server can be newer than the page that is open.
      const word = t(isFlag(kind) ? `accounting.review.flags.${kind}` : 'accounting.review.flags.other')
      const flag = withAmount(word, finding, currency)
      const fields = (detail?.fields ?? []).map(({ field, read, sent }) => {
        const name = isField(field)
          ? t(`accounting.review.fields.${field}`, { currency: '' })
          : (facts.nameOf(field) ?? field)
        const write = (text: string) => facts.write(field, text) ?? writeRead(field, text, locale, unit)
        if (kind === 'doubted-by-reading') return name
        const now = write(sent)
        return read === null || read === ''
          ? `${name} ${now}`
          : t('accounting.review.changedFrom', { field: name, sent: now, read: write(read) })
      })
      return fields.length === 0 ? flag : `${flag}: ${fields.join(', ')}`
    })
    if (doubts.length > 0 && !findings.some(({ kind }) => kind === 'doubted-by-reading')) {
      words.push(t('accounting.review.flags.unsure'))
    }
    return words.join(' · ')
  }
}
