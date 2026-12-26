import type { TestProject } from 'vitest/node'
import { type Keycloak, startKeycloak } from './support/keycloak.ts'
import { valid } from './valid-env.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    keycloak: Keycloak
  }
}

/** Starts one Keycloak for the whole test run. Its OpenID Connect client returns to the public URL of the tests. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const { stop, ...keycloak } = await startKeycloak(valid.PUBLIC_URL)
  project.provide('keycloak', keycloak)
  return stop
}
