import { defineConfig } from 'vitest/config'

// The tests that need Keycloak have a configuration of their own, so that no other run waits for it to start.
export default defineConfig({
  test: {
    include: ['test/keycloak/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts', './test/global-setup-mail.ts', './test/global-setup-keycloak.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
