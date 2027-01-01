// Run with: node --test infra/third-party-notices.test.mjs

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { KEPT, notices, shippedPackages } from './third-party-notices.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'reimbear-notices-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

let folders = 0

/** A new folder that holds these files, by their path. */
function folderOf(files) {
  const folder = join(scratch, String(++folders))
  mkdirSync(folder)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  return folder
}

const packageOf = (name, version, files) => ({ name, version, folder: folderOf(files) })

/** What is kept when a test is not about it: the licences of the programs, which are always there. */
const PROGRAMS = { 'age-1.0.0/LICENSE': 'The licence of age', 'node-1.0.0/LICENSE': 'The licence of Node.js' }
const NOTHING_KEPT = folderOf(PROGRAMS)

/** The names above a text, as the notices give them. */
function namesAbove(document, text) {
  const part = document.split(/^={80}$/m).find((one) => one.includes(text))
  assert.ok(part, `the notices hold "${text}"`)
  return part
    .split(/^-{80}$/m)[0]
    .trim()
    .split('\n')
}

const count = (document, text) => document.split(text).length - 1

test('each package has its name, its version and its text, unchanged', () => {
  const text = 'MIT License\n\n  Copyright (c) Ada\n\n* "as is"\n'
  const document = notices([packageOf('one', '1.2.3', { 'LICENSE.md': text })], NOTHING_KEPT)
  assert.deepEqual(namesAbove(document, 'Copyright (c) Ada'), ['one 1.2.3'])
  assert.ok(document.includes(text))
})

test('a text that several packages share is there once, under their sorted names', () => {
  const document = notices(
    [
      packageOf('zebra', '1.0.0', { LICENSE: 'Shared text\n' }),
      packageOf('middle', '1.0.0', { LICENSE: 'Another text\n' }),
      packageOf('apple', '2.0.0', { license: 'Shared text\r\n\r\n' }),
      packageOf('apple', '1.0.0', { LICENCE: 'Shared text' }),
    ],
    NOTHING_KEPT,
  )
  assert.equal(count(document, 'Shared text'), 1)
  assert.deepEqual(namesAbove(document, 'Shared text'), ['apple 1.0.0', 'apple 2.0.0', 'zebra 1.0.0'])
  assert.ok(document.indexOf('Shared text') < document.indexOf('Another text'))
})

test('the order of the packages changes nothing', () => {
  const packages = ['b', 'a', 'c'].map((name) => packageOf(name, '1.0.0', { LICENSE: `Text of ${name}` }))
  assert.equal(notices(packages, NOTHING_KEPT), notices(packages.toReversed(), NOTHING_KEPT))
})

test('every notice of a package counts, also those of the code that it holds', () => {
  const files = {
    'license-mit': 'First choice',
    'license-cc0': 'Second choice',
    NOTICE: 'An attribution',
    'THIRD_PARTY_NOTICES.md': 'What it is built with',
    'lib/inner/LICENSE.txt': 'Inner code',
    'lib/notice.js': 'A program',
    'node_modules/other/LICENSE': 'Another package',
  }
  const document = notices([packageOf('one', '1.0.0', files)], NOTHING_KEPT)
  for (const text of ['First choice', 'Second choice', 'An attribution', 'What it is built with', 'Inner code']) {
    assert.deepEqual(namesAbove(document, text), ['one 1.0.0'])
  }
  assert.ok(!document.includes('A program'))
  assert.ok(!document.includes('Another package'))
})

test('a package without a text gets the one that is kept for it', () => {
  const kept = folderOf({ ...PROGRAMS, 'npm/@scope/silent/LICENSE': 'Kept text' })
  const document = notices([packageOf('@scope/silent', '1.0.0', { 'index.js': '' })], kept)
  assert.deepEqual(namesAbove(document, 'Kept text'), ['@scope/silent 1.0.0'])
})

test('it fails when a package has no licence text and none is kept, and names every such package', () => {
  const packages = [
    packageOf('silent', '1.0.0', { 'README.md': 'MIT' }),
    packageOf('fine', '1.0.0', { LICENSE: 'Text' }),
    // An attribution is no licence, and the licence of the code that a package holds is not its own.
    packageOf('partial', '2.0.0', { NOTICE: 'An attribution', 'lib/inner/LICENSE': 'Inner code' }),
    packageOf('empty', '3.0.0', { LICENSE: '\n' }),
  ]
  assert.throws(() => notices(packages, NOTHING_KEPT), {
    message: /silent 1\.0\.0.*partial 2\.0\.0.*empty 3\.0\.0/s,
  })
  assert.throws(
    () => notices(packages, NOTHING_KEPT),
    (error) => !error.message.includes('fine'),
  )
})

test('it fails when there is no package at all', () => {
  assert.throws(() => notices([], NOTHING_KEPT), /pnpm install/)
})

const LIBRARIES = `# Libraries

| Library  | Used under the terms of |
|----------|-------------------------|
| libpng   | [libpng License](https://example.com/a) |
| libvips  | LGPLv3 |
`
const imageLibraries = () =>
  packageOf('@img/sharp-libvips-linuxmusl-x64', '1.3.5', {
    'README.md': LIBRARIES,
    'versions.json': JSON.stringify({ png: '1.6.59', vips: '8.18.8' }),
  })
const keptForLibraries = {
  ...PROGRAMS,
  'libvips/LGPL-3.0.txt': 'The LGPL',
  'libvips/GPL-3.0.txt': 'The GPL',
}

test('each library that the package of libvips names has its text, and one under the LGPL has the GPL too', () => {
  const kept = folderOf({ ...keptForLibraries, 'libvips/libpng/LICENSE': 'The licence of libpng' })
  const document = notices([imageLibraries()], kept)
  const within = '(in @img/sharp-libvips-linuxmusl-x64 1.3.5)'
  assert.deepEqual(namesAbove(document, 'The licence of libpng'), [`libpng 1.6.59 ${within}`])
  for (const text of ['The LGPL', 'The GPL']) {
    assert.deepEqual(namesAbove(document, text), ['@img/sharp-libvips-linuxmusl-x64 1.3.5', `libvips 8.18.8 ${within}`])
  }
  // Whoever gets these libraries can get their source.
  assert.match(document, /https:\/\/github\.com\/lovell\/sharp-libvips\/tree\/v1\.3\.5/)
})

test('it fails when libvips brings a library whose text is not kept, or no list of its libraries', () => {
  assert.throws(() => notices([imageLibraries()], folderOf(keptForLibraries)), /libpng 1\.6\.59/)
  const unlisted = packageOf('@img/sharp-libvips-linuxmusl-x64', '1.3.5', { 'README.md': 'Nothing' })
  assert.throws(() => notices([unlisted], folderOf(keptForLibraries)), /names no library/)
})

test('age is there with what is compiled into it', () => {
  const kept = folderOf({
    'node-1.0.0/LICENSE': 'The licence of Node.js',
    'age-1.4.0/LICENSE': 'The licence of age',
    'age-1.4.0/go/LICENSE': 'The licence of Go',
    'age-1.4.0/vendor/filippo.io/hpke/LICENSE': 'The licence of hpke',
  })
  const document = notices([packageOf('one', '1.0.0', { LICENSE: 'Text' })], kept)
  assert.deepEqual(namesAbove(document, 'The licence of age'), ['age 1.4.0'])
  assert.deepEqual(namesAbove(document, 'The licence of Go'), ['Go (in age 1.4.0)'])
  assert.deepEqual(namesAbove(document, 'The licence of hpke'), ['filippo.io/hpke (in age 1.4.0)'])
})

test('Node.js is there, and the notices say what they leave out', () => {
  const document = notices([packageOf('one', '1.0.0', { LICENSE: 'Text' })], NOTHING_KEPT)
  assert.deepEqual(namesAbove(document, 'The licence of Node.js'), ['Node.js 1.0.0'])
  const introduction = document.split(/^={80}$/m)[0]
  assert.match(introduction, /Alpine Linux/)
  assert.match(introduction, /are not in this file/)
})

test('data of others is there with who made it and its licence', () => {
  const kept = folderOf({
    ...PROGRAMS,
    'data/Maps/NOTICE.txt': 'Made by Ada',
    'data/Maps/LICENCE.txt': 'Free to share',
  })
  const document = notices([packageOf('one', '1.0.0', { LICENSE: 'Text' })], kept)
  for (const text of ['Made by Ada', 'Free to share']) assert.deepEqual(namesAbove(document, text), ['Maps'])
})

test('it fails when the licence of a program is not kept', () => {
  const packages = [packageOf('one', '1.0.0', { LICENSE: 'Text' })]
  assert.throws(() => notices(packages, folderOf({ 'age-1.0.0/LICENSE': 'age' })), /licence of node is not kept/)
  assert.throws(() => notices(packages, folderOf({ 'node-1.0.0/LICENSE': 'node' })), /licence of age is not kept/)
})

test('the kept licences of age and of Node.js are those of the versions that the image holds', () => {
  const dockerfile = readFileSync(join(import.meta.dirname, 'Dockerfile'), 'utf8')
  for (const [program, address] of [
    ['age', /age\/releases\/download\/v([\d.]+)\//g],
    ['node', /^ARG NODE_IMAGE=node:([\d.]+)-alpine@/gm],
  ]) {
    const versions = [...dockerfile.matchAll(address)].map(([, version]) => version)
    assert.equal(versions.length, 1)
    assert.deepEqual(
      readdirSync(KEPT).filter((name) => name.startsWith(`${program}-`)),
      [`${program}-${versions[0]}`],
    )
  }
})

test('the notices of Reimbear itself hold what the API and the web app ship', () => {
  const packages = shippedPackages()
  const document = notices(packages)
  for (const name of ['fastify', 'react', '@anthropic-ai/sdk', '@fontsource-variable/gabarito', 'drizzle-orm']) {
    const { version } = packages.find((one) => one.name === name) ?? {}
    assert.ok(version, name)
    assert.match(document, new RegExp(`^${name} ${version.replaceAll('.', '\\.')}$`, 'm'))
  }
  assert.match(document, /SIL OPEN FONT LICENSE Version 1\.1/i)
  assert.match(document, /GNU LESSER GENERAL PUBLIC LICENSE/)
  // The licence of the list of cities asks for the name of who made it, its address, and that changes are said.
  assert.deepEqual(namesAbove(document, 'https://www.geonames.org/'), ['GeoNames'])
  assert.match(document, /https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//)
  assert.match(document, /Changed for Reimbear/)
  assert.match(document, /Creative Commons Attribution 4\.0 International Public License/)
  // What builds and tests Reimbear is not in it, and neither are its own packages.
  for (const name of ['vite', 'vitest', 'typescript', '@reimbear/core']) {
    assert.ok(!packages.some((one) => one.name === name), name)
  }
})
