import { defineConfig } from '@playwright/test'
import tests from './playwright.config.ts'

// Takes the pictures of the documentation, on the server and the database that the tests of the expenses have. It is a
// configuration of its own so that `pnpm e2e` never writes them.

const expenses = tests.projects?.find(({ name }) => name === 'expenses')
if (!expenses) throw new Error('The tests of the expenses have another name')

export default defineConfig({
  ...tests,
  use: { ...tests.use, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-GB' },
  projects: [{ ...expenses, name: 'pictures', testMatch: 'pictures.spec.ts' }],
})
