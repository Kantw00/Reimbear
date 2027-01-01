// Writes the licences of the work of others that Reimbear ships: every production dependency of the API and of the web
// app, the font, the image libraries that sharp brings, the list of cities, age and Node.js. Fails when one of them has no licence text. The
// system packages of the image are not in it, and the introduction says so.
//
// Usage: node infra/third-party-notices.mjs <file>
//
// It reads the packages that are installed, so run "pnpm install" first. The build of the web app runs it.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

/** The texts that the packages do not bring. See the README.md of this folder. */
export const KEPT = join(import.meta.dirname, 'licences')

/** The names of files that hold a licence, or what has to go with it. A program can be called "notice.js". */
const LICENCE = /^(?:licen[cs]es?|copying|copyright)(?:-[\w.-]+)?(?:\.(?:md|txt))?$/i
const NOTICE = /^(?:notice|patents|third[-_]party[-_]notices?)(?:\.(?:md|txt))?$/i

const IMAGE_LIBRARIES = '@img/sharp-libvips-'

/** Libraries whose name in versions.json is another one than theirs, with or without "lib". */
const VERSION_KEYS = { libultrahdr: 'uhdr' }

const RULE = '='.repeat(80)
const THIN_RULE = '-'.repeat(80)

const byCode = (one, other) => (one < other ? -1 : one > other ? 1 : 0)

/** The production dependencies of the API and of the web app, and of the packages of this repository that they use. */
export function shippedPackages() {
  const filters = ['@reimbear/api...', '@reimbear/web...'].flatMap((name) => ['--filter-prod', name])
  const answer = execFileSync('pnpm', [...filters, 'licenses', 'list', '--prod', '--json'], {
    cwd: join(import.meta.dirname, '..'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return Object.values(JSON.parse(answer))
    .flat()
    .flatMap(({ paths }) => paths)
    .map((folder) => {
      const { name, version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
      return { name, version, folder }
    })
}

/** The files of a folder that `isWanted` accepts by their name, without those of the packages installed in it. */
function filesIn(folder, isWanted) {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : filesIn(path, isWanted)
      return entry.isFile() && isWanted(entry.name) ? [path] : []
    })
    .sort(byCode)
}

/** The text of a file, with the line breaks of this system and none around it. The words stay as they are. */
const textOf = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').replace(/^\n+/, '').trimEnd()

const textsIn = (folder, isWanted = () => true) =>
  filesIn(folder, isWanted)
    .map(textOf)
    .filter((text) => text !== '')

/** A package with every notice in it. Its own licence is at its root, or kept here. */
function packageEntry({ name, version, folder }, kept) {
  const hasOwn = filesIn(folder, (file) => LICENCE.test(file)).some(
    (path) => dirname(path) === folder && textOf(path) !== '',
  )
  const texts = textsIn(folder, (file) => LICENCE.test(file) || NOTICE.test(file))
  const others = hasOwn ? [] : textsIn(join(kept, 'npm', name))
  return { label: `${name} ${version}`, texts: [...texts, ...others], isComplete: hasOwn || others.length > 0 }
}

/** The LGPL-3.0 adds to the GPL-3.0, so both go with what is under it. */
const lesserTexts = (kept) => ['LGPL-3.0.txt', 'GPL-3.0.txt'].map((file) => textOf(join(kept, 'libvips', file)))

/** The package of libvips and each library in it, which its README names in a table with the licence it is used under. */
function imageLibraryEntries({ name, version, folder }, kept) {
  const label = `${name} ${version}`
  const rows = [...readFileSync(join(folder, 'README.md'), 'utf8').matchAll(/^\|\s*([\w.-]+)\s*\|\s*(.+?)\s*\|$/gm)]
  const libraries = rows.filter(([, library]) => library !== 'Library' && !/^-+$/.test(library))
  if (libraries.length === 0) throw new Error(`The README.md of ${label} names no library`)
  const versions = JSON.parse(readFileSync(join(folder, 'versions.json'), 'utf8'))

  const entries = libraries.map(([, library, terms]) => {
    const itsVersion = versions[VERSION_KEYS[library] ?? library] ?? versions[library.replace(/^lib/, '')]
    const texts = terms.startsWith('LGPL') ? lesserTexts(kept) : textsIn(join(kept, 'libvips', library))
    const named = itsVersion === undefined ? library : `${library} ${itsVersion}`
    return { label: `${named} (in ${label})`, texts, isComplete: texts.length > 0 }
  })
  return [{ label, texts: lesserTexts(kept), isComplete: true }, ...entries]
}

/** The folder that keeps the licence of a program of the image. Its name ends with the version. */
function programFolder(kept, program) {
  const folder = readdirSync(kept).find((name) => name.startsWith(`${program}-`))
  if (folder === undefined) throw new Error(`The licence of ${program} is not kept`)
  return folder
}

/** Node.js. Its licence holds those of what is compiled into it. */
function nodeEntry(kept) {
  const folder = programFolder(kept, 'node')
  const label = folder.replace('node-', 'Node.js ')
  return { label, texts: [textOf(join(kept, folder, 'LICENSE'))], isComplete: true }
}

/** The program age and what is compiled into it. The build of the image holds these texts to those of its source. */
function ageEntries(kept) {
  const folder = programFolder(kept, 'age')
  const label = folder.replace('-', ' ')
  return filesIn(join(kept, folder), () => true).map((path) => {
    const module = relative(join(kept, folder), dirname(path)).replaceAll(sep, '/')
    const part = module === 'go' ? 'Go' : module.replace(/^vendor\//, '')
    return { label: module === '' ? label : `${part} (in ${label})`, texts: [textOf(path)], isComplete: true }
  })
}

/** The data of others in our own packages: who made it, what was changed, and its licence. */
function dataEntries(kept) {
  const folder = join(kept, 'data')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .sort(byCode)
    .map((name) => ({ label: name, texts: textsIn(join(folder, name)), isComplete: true }))
}

function introduction(packages) {
  const sources = packages
    .filter(({ name }) => name.startsWith(IMAGE_LIBRARIES))
    .map(({ version }) => `  https://github.com/lovell/sharp-libvips/tree/v${version}`)
  return [
    'Reimbear holds the work of others. Here are the licences of the packages of its server and of its web app, of the',
    'font, of the image libraries, of the list of cities, of age and of Node.js, each once, under the names of what it',
    'covers.',
    'The licence of Reimbear itself, the AGPL-3.0, is in the file LICENSE.',
    '',
    'The image of Reimbear also holds the system packages of Alpine Linux, such as BusyBox, apk-tools, musl and OpenSSL.',
    'They keep their own licences, several of them the GPL, whose texts are not in this file. This command names the',
    'packages, their versions and their licences:',
    '  docker run --rm <image> apk list --installed',
    'Alpine Linux publishes how each one is built, and where its source code is:',
    '  https://gitlab.alpinelinux.org/alpine/aports',
    '',
    'This software is based in part on the work of the Independent JPEG Group.',
    'Portions of this software are copyright The FreeType Project (www.freetype.org). All rights reserved.',
    ...(sources.length === 0
      ? []
      : [
          '',
          'The image libraries of the @img/sharp-libvips packages are not changed by Reimbear. How they are built, and',
          'where the source code of each one is, stands here:',
          ...new Set(sources),
        ]),
  ].join('\n')
}

/** The notices as one text, which depends only on what is shipped. */
export function notices(packages, kept = KEPT) {
  if (packages.length === 0) throw new Error('No dependency is installed: run "pnpm install" first')
  const entries = [
    ...packages.flatMap((one) =>
      one.name.startsWith(IMAGE_LIBRARIES) ? imageLibraryEntries(one, kept) : [packageEntry(one, kept)],
    ),
    ...dataEntries(kept),
    ...ageEntries(kept),
    nodeEntry(kept),
  ]
  const missing = entries.filter(({ isComplete }) => !isComplete).map(({ label }) => label)
  if (missing.length > 0) {
    throw new Error(
      `No licence text for:\n${missing.map((label) => `  ${label}`).join('\n')}\nKeep it: see infra/licences/README.md`,
    )
  }

  const labelsOf = new Map()
  for (const { label, texts } of entries) {
    for (const text of texts) labelsOf.set(text, (labelsOf.get(text) ?? new Set()).add(label))
  }
  const parts = [...labelsOf]
    .map(([text, labels]) => ({ names: [...labels].sort(byCode).join('\n'), text }))
    .sort((one, other) => byCode(one.names, other.names) || byCode(one.text, other.text))
    .map(({ names, text }) => `${RULE}\n${names}\n${THIN_RULE}\n\n${text}\n`)
  return [introduction(packages), ...parts].join('\n\n')
}

if (import.meta.main) {
  const [file] = process.argv.slice(2)
  if (file === undefined) {
    console.error('Usage: node infra/third-party-notices.mjs <file>')
    process.exitCode = 1
  } else {
    writeFileSync(file, notices(shippedPackages()))
  }
}
