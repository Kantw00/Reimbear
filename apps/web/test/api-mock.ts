import { onTestFinished, vi } from 'vitest'

type Answer = (body: unknown, request: Request) => Response | Promise<Response>

/** An answer of the API. */
export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

/** For a test that only needs some page after sign-in, and takes that of the account. */
export const ACCOUNT_PAGE = {
  'GET /api/bank-account': () => json({ confirmed: null, pending: null, refused: null, held: null }),
  'GET /api/accounting-settings': () =>
    json({
      ...{ country: 'CH', currency: 'CHF', retentionYears: 10 },
      countryRules: { checked: false, retentionYears: 10, sources: [] },
    }),
  'GET /api/notice-preferences': () => json({ preferences: [] }),
  'GET /api/people/me': () => json({ manager: null, substitute: null, readingSeen: true }),
  'GET /api/people/approvers': () => json({ people: [] }),
}

/**
 * What the frame asks on every page, and the pages on which a test ends or that it only passes. A test that is not
 * about them gets an answer that holds nothing, without a word.
 */
const QUIET: Record<string, Answer> = {
  'GET /api/companies/current': () => json({ country: 'CH', currency: 'CHF' }),
  'GET /api/look': () => json({ version: 0 }),
  'GET /api/notices': () => json({ notices: [], unread: 0, next: null }),
  'GET /api/approvals': () => json({ reports: [], next: null }),
  'GET /api/members': () => json({ members: [] }),
  'GET /api/invitations': () => json({ invitations: [] }),
  'GET /api/teams': () => json({ teams: [] }),
  'GET /api/expenses': () => json({ expenses: [], next: null }),
  'GET /api/reports': () => json({ reports: [], next: null, owed: { amount: 0, currency: 'CHF' } }),
  'GET /api/maps': () => json({ on: false, provider: 'Geoapify' }),
  'GET /api/reading': () => json({ on: true, provider: 'anthropic' }),
  'GET /api/review': () => json({ expenses: [], totals: { expenses: 0, amount: 0, currency: 'CHF' }, next: null }),
  'GET /api/categories': () => json({ categories: [] }),
  'GET /api/projects': () => json({ projects: [] }),
  'GET /api/rules': () => json({ rules: [] }),
  'GET /api/policy': () => json({ isSet: false }),
  'GET /api/vat-rates': () => json({ country: null, own: [], ownOnOtherDays: [] }),
  'GET /api/account/sessions': () => json({ sessions: [] }),
  'GET /api/about': () => json({ version: '1.0.0', sourceUrl: 'https://code.example.com/reimbear' }),
  'GET /api/privacy/retention': () => json({ retentionYears: 10, reports: 0, others: 0, dueSince: null, leavers: [] }),
  ...ACCOUNT_PAGE,
}

/** The review looks at the trips of two years. A test has a clock of its own, so any year is answered. */
function quietYear(key: string): Answer | undefined {
  const year = /^GET \/api\/mileage\/years\/(\d{4})$/.exec(key)?.[1]
  return year === undefined ? undefined : () => json({ year: Number(year), currency: 'CHF', vehicles: [] })
}

/** The body of a request, or its text when it is no JSON, as for a file. */
function parse(text: string): unknown {
  try {
    return text === '' ? undefined : JSON.parse(text)
  } catch {
    return text
  }
}

/** An answer that waits until the test lets it go, for what a person does while a request is under way. */
export function held(answer: () => Response): { answer: () => Promise<Response>; release: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { answer: () => promise.then(answer), release: resolve }
}

/**
 * Answers the requests of the web app for one test. The answers are named by method and path, such as
 * `GET /api/session`, without the query. A request that has no answer fails the test.
 */
export function mockApi(answers: Record<string, Answer>): {
  calls: { key: string; body: unknown; company: string | null }[]
} {
  const calls: { key: string; body: unknown; company: string | null }[] = []
  const unanswered: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const key = `${request.method} ${new URL(request.url).pathname}`
    const quiet = answers[key] ? undefined : (QUIET[key] ?? quietYear(key))
    if (quiet) return quiet(undefined, request)
    const body = parse(await request.clone().text())
    calls.push({ key, body, company: request.headers.get('x-company-id') })
    const answer = answers[key]
    if (answer) return answer(body, request)
    unanswered.push(key)
    throw new TypeError(`The test has no answer for ${key}`)
  })
  // The app shows a request that fails as any other failure, so the test itself has to say what was missing.
  onTestFinished(() => {
    vi.unstubAllGlobals()
    if (unanswered.length > 0) throw new Error(`The test has no answer for ${[...new Set(unanswered)].join(', ')}`)
  })
  return { calls }
}
