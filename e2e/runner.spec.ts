import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { buildProblem } from './support/build.ts'
import { watch, whereIs } from './support/test.ts'

// What the runner says when something breaks. No server is needed: the pages are answered here.

const ORIGIN = 'http://reimbear.test'
const POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'"

/** Opens a page of the origin that is watched, with this content, and gives what was written down about it. */
async function problemsOf(page: Page, body: string, headers: Record<string, string> = {}): Promise<string[]> {
  const problems: string[] = []
  watch(page.context(), ORIGIN, problems)
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/missing') return route.fulfill({ status: 404, headers: { 'content-security-policy': POLICY } })
    return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': POLICY, ...headers }, body })
  })
  await page.goto(`${ORIGIN}/approvals#token=secret`)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)))
  return problems
}

test('a page without a fault has nothing written about it, a refusal that the app explains included', async ({
  page,
}) => {
  expect(await problemsOf(page, "<h1>Approvals</h1><script>fetch('/missing')</script>")).toEqual([])
})

test('an error that nothing caught is written down with the address, and without the token in it', async ({ page }) => {
  const problems = await problemsOf(page, "<script>throw new Error('it broke')</script>")
  expect(problems).toEqual([`An error of the page at ${ORIGIN}/approvals: it broke`])
})

test('a resource that the policy refuses is written down', async ({ page }) => {
  const problems = await problemsOf(page, '<img src="https://elsewhere.test/pixel.png" alt="">')
  expect(problems).toHaveLength(1)
  expect(problems[0]).toContain(`An error of the browser at ${ORIGIN}/approvals:`)
  expect(problems[0]).toContain('https://elsewhere.test/pixel.png')
})

test('an answer without the policy is written down', async ({ page }) => {
  const problems = await problemsOf(page, '<h1>Approvals</h1>', { 'content-security-policy': '' })
  expect(problems).toEqual([`An answer without Content-Security-Policy: 200 ${ORIGIN}/approvals`])
})

test('a page is known by its address and its heading', async ({ page, context }) => {
  await problemsOf(page, '<h1>Approvals</h1>')
  expect(await whereIs(page)).toBe(`${ORIGIN}/approvals, “Approvals”`)
  const other = await context.newPage()
  await problemsOf(other, '<p>Nothing</p>')
  expect(await whereIs(other)).toBe(`${ORIGIN}/approvals, without a main heading`)
})

test('a build that is missing or older than its source is named', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'reimbear-e2e-build-'))
  const write = async (path: string, seconds: number) => {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), '')
    await utimes(join(folder, path), seconds, seconds)
  }
  try {
    await write('apps/web/src/main.tsx', 1_000)
    expect(await buildProblem(folder)).toBe('The web app is not built. Run: pnpm build')
    await write('apps/web/dist/index.html', 2_000)
    await write('apps/web/src/app/App.test.tsx', 3_000)
    expect(await buildProblem(folder)).toBeNull()
    await write('packages/core/src/roles.ts', 3_000)
    expect(await buildProblem(folder)).toBe(
      'The build of the web app is older than packages/core/src/roles.ts. Run: pnpm build',
    )
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
