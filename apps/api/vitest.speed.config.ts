import { defineConfig } from 'vitest/config'

/** `pnpm run speed`: how long the server takes with two years of data. It is no part of `pnpm test`. */
export default defineConfig({
  test: {
    include: ['test/speed/**/*.speed.ts'],
    globalSetup: ['./test/global-setup.ts', './test/global-setup-mail.ts'],
    testTimeout: 600_000,
    hookTimeout: 120_000,
    // The tables are the point of the run: they are printed as they are.
    disableConsoleIntercept: true,
  },
})
