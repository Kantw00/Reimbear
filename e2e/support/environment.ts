import type { Keycloak } from '../../apps/api/test/support/keycloak.ts'

/** The port is fixed because Keycloak compares the addresses that it sends people back to letter by letter. */
export const PORT = 43117
export const ORIGIN = `http://localhost:${PORT}`

/** What the global setup started, for the server and for the tests, which run in processes of their own. */
export type TestEnvironment = {
  /** Every variable that the server is configured with. */
  server: Record<string, string>
  /** Row-level security does not apply to it. For the DNS of the tests, never for the product. */
  superuserUrl: string
  mailApiUrl: string
  keycloak: Keycloak
}

const VARIABLE = 'REIMBEAR_E2E'

/** Hands the environment to the processes that start from now on. */
export function shareEnvironment(environment: TestEnvironment): void {
  process.env[VARIABLE] = JSON.stringify(environment)
}

export function sharedEnvironment(): TestEnvironment {
  const shared = process.env[VARIABLE]
  if (shared === undefined) throw new Error('The global setup of the browser tests has not run')
  return JSON.parse(shared) as TestEnvironment
}
