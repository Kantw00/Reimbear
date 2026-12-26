import { defineConfig } from '@playwright/test'
import { ORIGIN } from './support/environment.ts'

const inCi = Boolean(process.env.CI)

export default defineConfig({
  testMatch: '*.spec.ts',
  globalSetup: './global-setup.ts',
  // One server and one company for the whole run: the tests follow each other.
  workers: 1,
  forbidOnly: inCi,
  // The longest path checks some thirty pages, each at two sizes and in two modes.
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: inCi ? [['list'], ['github']] : 'list',
  use: {
    baseURL: ORIGIN,
    viewport: { width: 1280, height: 800 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
      // The server of a project starts after the global setup, which starts what the server needs.
      webServer: {
        command: 'node --conditions=development server.ts',
        url: `${ORIGIN}/api/health`,
        // The server writes errors only, and each of them is worth reading beside the tests.
        stdout: 'pipe',
        // It lets go of the database before the global setup stops it.
        gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
      },
    },
  ],
})
