import type { paths } from '@reimbear/api-types'
import createClient from 'openapi-fetch'
import { codeOf } from './errors.ts'
import { readTab, writeTab } from './tab-storage.ts'

const COMPANY = 'reimbear.company'

/** The company that this tab works in. Another tab can work in another one. */
export function currentCompanyId(): string | null {
  return readTab(COMPANY)
}

/** Every later request is for this company. The screens choose one with `useCompany().choose`, which also tells them. */
export function setCompanyId(id: string | null): void {
  writeTab(COMPANY, id)
}

/**
 * The headers of a request that belongs to one company, whichever the tab is in when it leaves. Give them to each
 * request that follows another one, since the person can choose another company in between.
 */
export function inCompany(id: string): { 'X-Company-Id': string } {
  return { 'X-Company-Id': id }
}

let userId: string | null = null

/** The person whose pages this tab shows, or null when it knows of nobody. */
export function currentUserId(): string | null {
  return userId
}

/**
 * Every later request says that it is for this person, and the server refuses it with `SESSION_CHANGED` when another
 * tab gave the session to someone else. Only what loads the session calls it.
 */
export function setUserId(id: string | null): void {
  userId = id
}

type Refusal = { code: string; path: string; companyId: string | null }

const listeners = new Set<(refusal: Refusal) => void>()

/** Calls the listener for each request that fails, whoever made it. Returns the function that stops it. */
export function onRefusal(listener: (refusal: Refusal) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** For a request that does not go through `api`: tells the app of its failure, as of any other. */
export function reportRefusal(refusal: Refusal): void {
  for (const listener of listeners) listener(refusal)
}

/** What asks who has the session: it has nobody to name. */
const WHO = '/api/session'

const unknown = () => Response.json({ code: 'UNKNOWN' }, { status: 502 })

/**
 * The API, as its OpenAPI document describes it. A call never throws: whatever goes wrong, a proxy or the network
 * included, its `error` has a code.
 */
export const api = createClient<paths>({
  baseUrl: window.location.origin,
  credentials: 'same-origin',
  // Looked up at each call, so that a test can answer in its place.
  fetch: (request) => globalThis.fetch(request),
})

api.use({
  onRequest({ request, schemaPath }) {
    const id = currentCompanyId()
    if (id !== null && !request.headers.has('X-Company-Id')) request.headers.set('X-Company-Id', id)
    if (userId !== null && schemaPath !== WHO) request.headers.set('X-User-Id', userId)
  },
  async onResponse({ request, response }) {
    // The page that asked was someone else's. With an answer it would go on, and its next request would be for whoever
    // has the tab now.
    const named = request.headers.get('X-User-Id')
    if (named !== null && named !== userId) {
      return Response.json({ code: 'SESSION_CHANGED' }, { status: 401 })
    }
    if (response.ok) return
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null)
    const code = codeOf(body)
    reportRefusal({ code, path: new URL(request.url).pathname, companyId: request.headers.get('X-Company-Id') })
    return code === 'UNKNOWN' ? unknown() : undefined
  },
  onError: unknown,
})
