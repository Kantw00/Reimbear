import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { type Catalogue, catalogueOf } from './catalogues.ts'

const guide = await readFile(join(import.meta.dirname, '../../../docs/user-guide.md'), 'utf8')

function textsOf(messages: Catalogue): string[] {
  return Object.values(messages).flatMap((value) => (typeof value === 'string' ? [value] : textsOf(value)))
}

// The component gallery is not a page that the people of a company see.
const { gallery: _, ...ofTheApp } = catalogueOf('en')
const texts = new Set(textsOf(ofTheApp))

/** What a line has between quotation marks. The commands of a server have quotation marks of their own. */
function quotedIn(markdown: string): string[] {
  const words = markdown.replace(/^```.*?^```$/gms, '').replace(/`[^`\n]*`/g, '')
  return [...words.matchAll(/"([^"\n]*)"/g)].map(([, quoted = '']) => quoted)
}

test('the guide quotes the app with straight quotation marks, opened and closed on one line', () => {
  expect(guide).not.toMatch(/[“”„«»]/)
  const odd = guide.split('\n').filter((line) => (line.match(/"/g) ?? []).length % 2 === 1)
  expect(odd).toEqual([])
})

test('every page, button and state that the guide quotes is a text of the app', () => {
  const quoted = quotedIn(guide)
  expect(quoted).toContain('Send')
  expect(quoted.filter((words) => !texts.has(words))).toEqual([])
})

/** What stands under a heading of the guide, up to the next one. */
function partOf(heading: string): string {
  const [, rest] = guide.split(`\n### ${heading}\n`)
  if (rest === undefined) throw new Error(`The guide has no part "${heading}"`)
  return rest.split(/\n##+ /)[0] ?? ''
}

test('an account without an IBAN is entered and confirmed by the words that the app has for it', () => {
  // In Kenya, Canada and the United States the form starts with the national numbers, and links to the IBAN.
  expect(quotedIn(partOf('Enter your bank account'))).toEqual(
    expect.arrayContaining(['This account has no IBAN', 'This account has an IBAN']),
  )
  for (const part of ['Set it up once', 'Confirm the bank accounts']) {
    expect(quotedIn(partOf(part))).toEqual(expect.arrayContaining(['Confirm the IBAN', 'Confirm the account']))
  }
})

test('the first rate for trips reaches back to the oldest one, which only an administrator can set', () => {
  const rates = partOf('Mileage rates')
  expect(rates).not.toContain('today at the earliest')
  expect(rates).toMatch(/administrator can also choose a day that has passed/)
  expect(rates).toMatch(/from the day of the oldest trip/)
})

test('wherever the official mileage rates are promised, the guides say that they need the currency of the country', async () => {
  const [readme, hosting] = await Promise.all(
    ['README.md', 'docs/self-hosting.md'].map((file) => readFile(join(import.meta.dirname, '../../..', file), 'utf8')),
  )
  const inItsCurrency = /in the currency of (its|the|that|their) country/
  for (const text of [readme, hosting, partOf('Mileage rates'), partOf('What Reimbear brings, and what you enter')]) {
    expect(text).toMatch(inItsCurrency)
  }
  // Where the currency is chosen, which cannot be changed later.
  expect(partOf('The first hour, in twelve steps')).toMatch(inItsCurrency)
})

test('the guide and the app add a year for books that close on another day, and one for the deadline of the return', () => {
  expect(partOf('Old data and the legal period')).toMatch(
    /one more if the law counts from the deadline of the tax return/,
  )
  const deadline = {
    en: 'deadline of the tax return',
    de: 'Frist der Steuererklärung',
    fr: 'échéance de la déclaration fiscale',
    it: 'scadenza della dichiarazione fiscale',
  } as const
  for (const locale of ['en', 'de', 'fr', 'it'] as const) {
    const hint = textsOf(catalogueOf(locale)).filter((text) => text.includes(deadline[locale]))
    expect(hint, locale).toHaveLength(1)
  }
})
