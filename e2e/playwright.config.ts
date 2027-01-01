import { defineConfig, type Project } from '@playwright/test'
import { type InstallationName, ORIGINS } from './support/environment.ts'

const inCi = Boolean(process.env.CI)

/** The tests of a file, on an installation of their own. */
function withServer(name: InstallationName): Project {
  return {
    name,
    testMatch: `${name}.spec.ts`,
    use: { browserName: 'chromium', baseURL: ORIGINS[name] },
    // The server of a project starts after the global setup, which starts what the server needs.
    webServer: {
      command: `node --conditions=development server.ts ${name}`,
      url: `${ORIGINS[name]}/api/health`,
      // The server writes errors only, and each of them is worth reading beside the tests.
      stdout: 'pipe',
      // It lets go of the database before the global setup stops it.
      gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
    },
  }
}

export default defineConfig({
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  // The tests of a file follow each other in one company.
  workers: 1,
  forbidOnly: inCi,
  // The longest path checks some thirty pages, each at two sizes and in two modes.
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: inCi ? [['list'], ['github']] : 'list',
  use: {
    viewport: { width: 1280, height: 800 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'runner', testMatch: 'runner.spec.ts', use: { browserName: 'chromium' } },
    withServer('foundation'),
    withServer('expenses'),
    withServer('anywhere'),
  ],
})
