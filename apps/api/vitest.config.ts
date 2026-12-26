import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Starts the PostgreSQL server that the tests share.
    globalSetup: ['./test/global-setup.ts'],
    // The tests talk to a real database, on a machine that may be busy with other work.
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
