import { join } from 'node:path'
import { expect, test } from 'vitest'
import { languageAlone, languageAloneIn } from './language-alone.ts'

test('nothing of the app is written in a language alone, without the country of the company', async () => {
  expect(await languageAloneIn(join(import.meta.dirname, '../src'))).toEqual([])
})

test('an Intl object, an amount or a comparison with the language is found', () => {
  const source = [
    'const day = new Intl.DateTimeFormat(i18n.language, { month: "long" })',
    'const amount = formatAmount(round(total, 2), currency, i18n.language)',
    'const figures = formatFigures(total, currency, language)',
    'const list = Intl.ListFormat()',
    'names.sort((a, b) => a.localeCompare(b, language))',
    'const text = total.toLocaleString()',
    'const price = formatPriceIn(rate, currency, language, digits)',
  ].join('\n')
  expect(languageAlone(source)).toEqual([
    '1: Intl.DateTimeFormat(i18n.language)',
    '2: formatAmount(i18n.language)',
    '3: formatFigures(language)',
    '4: Intl.ListFormat()',
    '5: localeCompare(language)',
    '6: .toLocaleString(',
    '7: formatPriceIn(language)',
  ])
})

test('a language that is only called a locale is found', () => {
  const source = [
    'const locale = i18n.language',
    'function write(value: number, locale: string) {',
    '  return new Intl.NumberFormat(locale).format(value)',
    '}',
  ].join('\n')
  expect(languageAlone(source)).toEqual(['1: const locale = i18n.language', '2: locale: string'])
})

test('what takes the locale of the company is not reported', () => {
  const source = [
    '// new Intl.NumberFormat(language)',
    'const locale = useLocale()',
    'const { region } = new Intl.Locale(navigator.language)',
    'const write = (value: number, locale: RegionalLocale) => new Intl.NumberFormat(locale, { style: "percent" })',
    'const amount = formatAmount(',
    '  sum(rows.map(({ amount }) => amount)),',
    '  currency,',
    '  locale,',
    ')',
  ].join('\n')
  expect(languageAlone(source)).toEqual([])
})
