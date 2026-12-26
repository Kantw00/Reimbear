import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // These tests start an identity provider, which takes a minute and a lot of memory.
    exclude: [...configDefaults.exclude, 'test/keycloak/**'],
    // Builds the entry points that some tests run, then starts the PostgreSQL server and the mail server that the
    // tests share.
    globalSetup: [
      './test/global-setup-build.ts',
      './test/global-setup.ts',
      './test/global-setup-mail.ts',
      './test/global-setup-routes.ts',
    ],
    setupFiles: ['./test/support/called-routes.ts'],
    // The tests talk to a real database, on a machine that may be busy with other work.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // An email goes through a job and a mail server before a test sees it.
    expect: { poll: { timeout: 10_000 } },
  },
})
