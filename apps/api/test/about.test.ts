import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { commitOf } from '../scripts/write-version.ts'
import { loadConfig } from '../src/config.ts'
import { buildServer } from '../src/server.ts'
import { publishedSource } from '../src/version.ts'
import { quiet } from './valid-env.ts'

const root = JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')) as { version: string }

async function about(env: NodeJS.ProcessEnv = quiet) {
  const app = await buildServer(loadConfig(env))
  onTestFinished(() => app.close())
  const answer = await app.inject('/api/about')
  return [answer.statusCode, answer.json()]
}

test('anyone can ask which version runs, and where its source code is', async () => {
  expect(await about()).toEqual([
    200,
    { version: root.version, sourceUrl: `https://github.com/Kantw00/Reimbear/tree/v${root.version}` },
  ])
})

test('whoever runs a changed version names the source code of that one', async () => {
  const [, answer] = await about({ ...quiet, SOURCE_URL: 'https://code.example.com/our-reimbear?at=1.0.0-acme' })
  expect(answer).toMatchObject({ sourceUrl: 'https://code.example.com/our-reimbear?at=1.0.0-acme' })
})

test('the built server, which has no repository around it, says the same version', async () => {
  const built = pathToFileURL(join(import.meta.dirname, '../dist/version.js')).href
  expect(await import(built)).toMatchObject({ VERSION: root.version })
  const kept = JSON.parse(readFileSync(join(import.meta.dirname, '../dist/version.json'), 'utf8'))
  expect(kept).toEqual({ version: root.version, commit: commitOf(join(import.meta.dirname, '../../..')) })
})

test('the source code is that of the commit of the build, and of the version when the commit is not known', () => {
  const commit = '0123456789abcdef0123456789abcdef01234567'
  expect(publishedSource('1.2.3', commit)).toBe(`https://github.com/Kantw00/Reimbear/tree/${commit}`)
  expect(publishedSource('1.2.3', null)).toBe('https://github.com/Kantw00/Reimbear/tree/v1.2.3')
})

function emptyFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'reimbear-version-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

test('the build finds the commit of a clone: on a branch, once Git has packed it, and on a tag', () => {
  const folder = emptyFolder()
  const git = (...rest: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...rest],
      { cwd: folder, encoding: 'utf8', stdio: 'pipe' },
    ).trim()
  const commit = () => git('commit', '--quiet', '--allow-empty', '--no-verify', '--message', 'A change')
  git('init', '--quiet', '--initial-branch', 'team/main')
  expect(commitOf(folder)).toBeNull()

  commit()
  const first = git('rev-parse', 'HEAD')
  expect(first).toMatch(/^[0-9a-f]{40}$/)
  expect(commitOf(folder)).toBe(first)

  git('tag', 'v1.0.0')
  git('pack-refs', '--all')
  expect(commitOf(folder)).toBe(first)

  // The branch moves on. Its packed name still says the first commit.
  commit()
  expect(commitOf(folder)).toBe(git('rev-parse', 'HEAD'))
  expect(commitOf(folder)).not.toBe(first)

  git('checkout', '--quiet', 'v1.0.0')
  expect(commitOf(folder)).toBe(first)
})

test('the build knows no commit without a clone', () => {
  const folder = emptyFolder()
  expect(commitOf(folder)).toBeNull()
  mkdirSync(join(folder, '.git'))
  writeFileSync(join(folder, '.git/HEAD'), 'something else\n')
  expect(commitOf(folder)).toBeNull()
})
