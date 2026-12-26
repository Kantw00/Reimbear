import { json } from './api-mock.ts'

export const ADA = {
  id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03',
  name: 'Ada Admin',
  email: 'ada@acme.test',
  locale: 'en',
}

export const ACME = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', name: 'Acme', roles: ['admin'], ssoRequired: false }

/** Who has the session: nobody, or a person, with what the session still owes. */
export type Visitor = { user: typeof ADA; next: 'second-factor' | 'second-factor-setup' | null } | null

/** Answers the questions that the app asks at every address. `become` changes who has the session. */
export function sessionAnswers(visitor: Visitor, { setupNeeded = false } = {}) {
  let now = { visitor, setupNeeded }
  return {
    become(next: Visitor) {
      now = { visitor: next, setupNeeded: false }
    },
    answers: {
      'GET /api/setup': () => json({ setupNeeded: now.setupNeeded, signups: 'closed' }),
      'GET /api/session': () =>
        now.visitor === null
          ? json({ code: 'UNAUTHENTICATED' }, 401)
          : json({ ...now.visitor, method: 'password', ssoCompanyId: null }),
      'GET /api/companies': () => json({ companies: [ACME] }),
      'GET /api/companies/current': () => json({}),
    },
  }
}
