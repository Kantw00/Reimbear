import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  build: {
    // Every asset stays a file of its own. An inlined asset is a data: URL, which a strict content security policy
    // refuses.
    assetsInlineLimit: 0,
  },
  test: {
    environment: 'jsdom',
    // One page per worker instead of one per file. The files still run apart, and the suite is faster.
    pool: 'vmThreads',
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.ts'],
    // The first file completes the test environment and has to run before React is loaded, which the second does.
    setupFiles: ['test/environment.ts', 'test/setup.ts'],
  },
})
