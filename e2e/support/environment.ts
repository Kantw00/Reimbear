import type { Keycloak } from '../../apps/api/test/support/keycloak.ts'

/**
 * The installations of the tests: a server of its own with a database of its own for each file of tests, so that each
 * starts with an empty one and none depends on what another left. The ports are fixed because Keycloak compares the
 * addresses that it sends people back to letter by letter.
 */
export const ORIGINS = {
  foundation: 'http://localhost:43117',
  expenses: 'http://localhost:43118',
  anywhere: 'http://localhost:43119',
} as const

export type InstallationName = keyof typeof ORIGINS

export type Installation = {
  /** Every variable that the server is configured with. */
  server: Record<string, string>
  /** Row-level security does not apply to it. For the DNS of the tests, never for the product. */
  superuserUrl: string
  /** What stands in for the provider that reads receipts. */
  readingUrl: string
  /** What stands in for the provider that finds addresses and measures ways. */
  mapsUrl: string
}

/** What the global setup started, for the servers and for the tests, which run in processes of their own. */
export type TestEnvironment = {
  installations: Record<InstallationName, Installation>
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

export function isInstallation(name: string | undefined): name is InstallationName {
  return name !== undefined && Object.hasOwn(ORIGINS, name)
}
