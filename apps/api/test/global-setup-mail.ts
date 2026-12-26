import type { TestProject } from 'vitest/node'
import { startMailpit } from './support/mailpit.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    /** The mail server that the test files share, and the address of its API for `mailboxAt`. */
    mail: { smtpUrl: string; apiUrl: string }
  }
}

/** Starts one mail server for the whole test run. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const { smtpUrl, apiUrl, stop } = await startMailpit()
  project.provide('mail', { smtpUrl, apiUrl })
  return stop
}
