import { glob, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** `Intl.Locale` reads a language and writes nothing. */
const WRITERS =
  /\bIntl\.(?!Locale\b)[A-Z]\w+(?=\()|\b(?:format(?:Amount|Figures|Number|PriceIn|Price)|localeCompare)(?=\()/g
/** Where each takes the locale. `Intl` takes it first. */
const POSITION: Record<string, number> = {
  ...{ formatAmount: 2, formatFigures: 2, formatPriceIn: 2 },
  ...{ formatNumber: 1, formatPrice: 1, localeCompare: 1 },
}

/** The arguments of a call whose parenthesis opens at `start`. */
function argumentsAt(code: string, start: number): string[] {
  const parts = ['']
  let depth = 0
  for (const sign of code.slice(start + 1)) {
    if (depth === 0 && sign === ')') break
    if (depth === 0 && sign === ',') {
      parts.push('')
      continue
    }
    if ('([{'.includes(sign)) depth += 1
    if (')]}'.includes(sign)) depth -= 1
    parts[parts.length - 1] += sign
  }
  return parts.map((part) => part.trim())
}

/**
 * Where a source writes something in a language and not as the country of the company does: what writes takes `locale`,
 * which comes from `useLocale` or from whoever calls. Each line has its number.
 */
export function languageAlone(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, (comment) => comment.replace(/[^\n]/g, ' '))
  const found: { at: number; what: string }[] = []
  const calls = [...code.matchAll(WRITERS)]
  for (const { 0: name, index } of calls) {
    const given = argumentsAt(code, index + name.length)[POSITION[name] ?? 0]
    // Codes and days written YYYY-MM-DD are compared without a language.
    if (name === 'localeCompare' && given === undefined) continue
    if (given !== 'locale') found.push({ at: index, what: `${name}(${given ?? ''})` })
  }
  for (const { 0: name, index } of code.matchAll(/\.toLocale(?:Date|Time)?String\(/g)) {
    found.push({ at: index, what: name })
  }
  if (calls.length > 0) {
    // `Intl` takes any text: the name alone does not say that it is a locale of a country.
    for (const { 0: name, index } of code.matchAll(
      /\blocale\??: string\b|\b(?:const|let) locale\b(?!: RegionalLocale\b| = useLocale\(\)).*/g,
    )) {
      found.push({ at: index, what: name })
    }
  }
  return found
    .sort((one, other) => one.at - other.at)
    .map(({ at, what }) => `${code.slice(0, at).split('\n').length}: ${what}`)
}

/** The same in every source of a folder, apart from its tests. */
export async function languageAloneIn(folder: string): Promise<string[]> {
  const found: string[] = []
  for await (const path of glob('**/*.{ts,tsx}', { cwd: folder })) {
    if (/\.test\.tsx?$/.test(path)) continue
    for (const each of languageAlone(await readFile(join(folder, path), 'utf8'))) found.push(`${path}:${each}`)
  }
  return found.sort()
}
