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
