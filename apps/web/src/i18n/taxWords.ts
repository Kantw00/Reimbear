import type { Language } from './index.ts'

type Messages = { [key: string]: string | Messages }

/** What a text about VAT says where nobody knows the tax by that name, from the longest word to the shortest. */
const WORDS: Record<Language, readonly (readonly [pattern: RegExp, words: string])[]> = {
  en: [[/\bVAT\b/g, 'tax']],
  fr: [[/\bTVA\b/g, 'taxe']],
  de: [
    [/(?:Mehrwertsteuers|MWST-S)(atz|ätze)/g, 'Steuers$1'],
    [/MWST-Konto/g, 'Steuerkonto'],
    [/MWST-pflichtig/g, 'steuerpflichtig'],
    [/Mehrwertsteuer|MWST/g, 'Steuer'],
  ],
  it: [
    [/\b(aliquot[ae]|conto) IVA\b/gi, '$1 d’imposta'],
    [/\bfini IVA\b/g, 'fini dell’imposta'],
    [/\bIVA\b/g, 'imposta'],
  ],
}

/** The beginning of a text or of a sentence, which the new word may now be at. */
const BEGINNING = /(^|[.!?]\s+)(tax|taxe|imposta)(?!\p{L})/gu

/**
 * The same texts for a company in a country that we have no rules for, where "VAT" may be the wrong name. Only the
 * texts change, and nothing that a person wrote: the values are put in afterwards. So there is one text of each in the
 * catalogues.
 */
export function withoutVat(messages: Messages, language: Language): Messages {
  const write = (text: string) => {
    const named = WORDS[language].reduce((now, [pattern, words]) => now.replace(pattern, words), text)
    if (named === text) return text
    return named.replace(BEGINNING, (_, before: string, [first = '', ...rest]: string) => {
      return `${before}${first.toUpperCase()}${rest.join('')}`
    })
  }
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [
      key,
      typeof value === 'string' ? write(value) : withoutVat(value, language),
    ]),
  )
}

/** The texts with those of `others` in the place of the ones that have the same key. */
export function replacedBy(messages: Messages, others: Messages): Messages {
  const replaced = Object.entries(others).map(([key, value]) => {
    const before = messages[key]
    return [key, typeof value === 'string' || typeof before !== 'object' ? value : replacedBy(before, value)]
  })
  return { ...messages, ...Object.fromEntries(replaced) }
}

/** Where `t` finds the texts for such a company. */
export const NO_RULES = { ns: ['noRules', 'translation'] } as const
