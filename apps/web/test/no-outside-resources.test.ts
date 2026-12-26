import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { beforeAll, expect, test } from 'vitest'
import { outsideUrls, outsideUrlsIn } from './outside-urls.ts'

const root = join(import.meta.dirname, '..')
const dist = join(root, 'dist')

/** Builds the app as the command line does: in a process of its own, without the variables of the test runner. */
async function build(...options: string[]): Promise<void> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'NODE_ENV' && !name.startsWith('VITEST')),
  )
  const vite = join(root, 'node_modules/vite/bin/vite.js')
  await promisify(execFile)(process.execPath, [vite, 'build', '--logLevel', 'error', ...options], { cwd: root, env })
}

async function scriptsIn(folder: string): Promise<string> {
  const files = (await readdir(folder, { recursive: true })).filter((file) => file.endsWith('.js'))
  expect(files.length).toBeGreaterThan(0)
  return (await Promise.all(files.map((file) => readFile(join(folder, file), 'utf8')))).join('\n')
}

// The production build, as `pnpm build` makes it: it reads the built code of the packages that the app needs.
beforeAll(async () => {
  await promisify(execFile)('pnpm', ['--filter', '@reimbear/web^...', 'build'], { cwd: root })
  await build()
}, 120_000)

test('the built app references no other site', async () => {
  expect(await outsideUrlsIn(dist)).toEqual([])
})

test('the built app bundles its font', async () => {
  const files = await readdir(dist, { recursive: true })
  expect(files.filter((file) => /gabarito-latin-wght-normal.*\.woff2$/.test(file))).toHaveLength(1)
  const styles = await Promise.all(
    files.filter((file) => file.endsWith('.css')).map((file) => readFile(join(dist, file), 'utf8')),
  )
  expect(styles.join('\n')).toMatch(/@font-face\s*\{[^}]*font-family:\s*["']?Gabarito["']?[;}]/)
  expect(styles.join('\n')).not.toContain('data:')
})

test('the build leaves to the browser what depends on the mode of the theme', async () => {
  // The theme is put on the page when the app starts, so the build does not know its colour scheme. A style that
  // the build rewrites for older browsers with properties of its own would never get them.
  const files = (await readdir(dist, { recursive: true })).filter((file) => file.endsWith('.css'))
  const styles = await Promise.all(files.map((file) => readFile(join(dist, file), 'utf8')))
  expect(styles.join('\n')).not.toContain('--lightningcss')
})

test('the built page keeps clear what its banner and its messages cover', async () => {
  // The shell and the message region say how much of the upper and lower edge they cover (useCoveredEdge). The page
  // has to use both when it scrolls to a control that takes the focus, or the control is hidden under them.
  const files = (await readdir(dist, { recursive: true })).filter((file) => file.endsWith('.css'))
  const styles = (await Promise.all(files.map((file) => readFile(join(dist, file), 'utf8')))).join('\n')
  const [, padding = ''] = /html\s*\{[^}]*scroll-padding-block:([^;}]*)/.exec(styles) ?? []
  expect(padding).toMatch(/var\(--rb-covered-top,\s*0(?:px)?\).*var\(--rb-covered-bottom,\s*0(?:px)?\)/s)
})

test('the built app bundles its tab icon', async () => {
  const files = await readdir(dist, { recursive: true })
  expect(files.filter((file) => /favicon.*\.svg$/.test(file))).toHaveLength(1)
  expect(await scriptsIn(dist)).toMatch(/assets\/favicon[\w-]*\.svg/)
})

test('the component gallery and the layout pages are in development builds only', async () => {
  expect(await scriptsIn(dist)).not.toContain('dev/components')
  expect(await scriptsIn(dist)).not.toContain('dev/layouts')

  const development = await mkdtemp(join(tmpdir(), 'reimbear-web-'))
  try {
    await build('--mode', 'development', '--outDir', development, '--emptyOutDir')
    expect(await scriptsIn(development)).toContain('dev/components')
    expect(await scriptsIn(development)).toContain('dev/layouts')
    expect(await outsideUrlsIn(development)).toEqual([])
  } finally {
    await rm(development, { recursive: true, force: true })
  }
}, 120_000)

test('addresses of other sites are found wherever a page can name one', () => {
  const page = [
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Gabarito">',
    '<script src="//cdn.example.com/app.js"></script>',
    '<style>@font-face { src: url(//fonts.example.org/a.woff2) } .a { background: url("http://example.net/a.png") }</style>',
    '<script>fetch(`https://api.example.com/v1`); import("//example.io/x.js")</script>',
  ].join('\n')
  expect(outsideUrls(page)).toEqual([
    'https://fonts.googleapis.com/css2?family=Gabarito',
    '//cdn.example.com/app.js',
    '//fonts.example.org/a.woff2',
    'http://example.net/a.png',
    'https://api.example.com/v1',
    '//example.io/x.js',
  ])
})

test('an address that looks like a known one is still reported', () => {
  const script =
    'fetch("http://localhost:8080/x"); fetch("https://react.dev/errors/../x"); import("https://reactrouter.com/x.js")'
  expect(outsideUrls(script)).toEqual([
    'http://localhost:8080/x',
    'https://react.dev/errors/../x',
    'https://reactrouter.com/x.js',
  ])
})

test('addresses of the app itself and XML namespaces are not reported', () => {
  const page = [
    '<script type="module" src="/assets/index.js"></script><a href="/dev/components">x</a>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"></svg>',
    '.a { background: url(/assets/a.svg) } // a comment, then a//b and 1 // 2',
  ].join('\n')
  expect(outsideUrls(page)).toEqual([])
})
