import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'

export { expect }

/** What the browser says of an answer that the app asked for and explains to the person itself. */
const EXPLAINED_BY_THE_APP = /^Failed to load resource: the server responded with a status of 4\d\d/

/** Where a page is: its address, and its main heading. For a message, so it never fails. */
export async function whereIs(page: Page): Promise<string> {
  if (page.isClosed()) return 'a page that is closed'
  const heading = await page
    .getByRole('heading', { level: 1 })
    .first()
    .textContent({ timeout: 1_000 })
    .catch(() => null)
  return `${addressOf(page)}, ${heading === null ? 'without a main heading' : `“${heading}”`}`
}

/** Without what follows the hash: a link of an email carries its token there. */
const addressOf = (page: Page) => page.url().split('#')[0] ?? ''

/**
 * Writes down what goes wrong in the pages of a context without stopping a test: an error that nothing caught, a
 * resource that the browser refused, an answer of the server without the policy that says what a page may load. Only the
 * pages and the answers of `origin` count: the sign-in page of an identity provider is not ours.
 */
export function watch(context: BrowserContext, origin: string, problems: string[]): void {
  context.on('weberror', (error) => {
    const page = error.page()
    if (page && !page.url().startsWith(origin)) return
    problems.push(`An error of the page at ${page ? addressOf(page) : origin}: ${error.error().message}`)
  })
  context.on('console', (message) => {
    const page = message.page()
    if (message.type() !== 'error' || !page?.url().startsWith(origin)) return
    if (EXPLAINED_BY_THE_APP.test(message.text())) return
    problems.push(`An error of the browser at ${addressOf(page)}: ${message.text()}`)
  })
  context.on('response', (response) => {
    if (!response.url().startsWith(`${origin}/`) || response.headers()['content-security-policy']) return
    problems.push(`An answer without Content-Security-Policy: ${response.status()} ${response.url().split('#')[0]}`)
  })
}

/**
 * The test of the browser tests. Whatever contexts a test opens, it fails at its end when one of their pages had an
 * error that the test did not look for, and a failure says where each open page was.
 */
export const test = base.extend<{ watched: undefined }>({
  watched: [
    async ({ browser, baseURL }, use, info) => {
      const problems: string[] = []
      const contexts: BrowserContext[] = [...browser.contexts()]
      const start = (context: BrowserContext) => watch(context, baseURL ?? '', problems)
      const add = (context: BrowserContext) => {
        contexts.push(context)
        start(context)
      }
      contexts.forEach(start)
      browser.on('context', add)
      await use(undefined)
      browser.off('context', add)

      if (info.status !== info.expectedStatus) {
        for (const page of contexts.flatMap((context) => context.pages())) {
          if (page.url() === 'about:blank') continue
          info.errors.push({ message: `A page was at ${await whereIs(page)}` })
        }
      }
      expect.soft([...new Set(problems)], 'what went wrong in the pages').toEqual([])
    },
    { auto: true },
  ],
})
