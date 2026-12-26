import { subscribe } from 'node:diagnostics_channel'
import { writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterAll, expect } from 'vitest'

// Notes which routes answer the requests of each test file. `global-setup-routes.ts` reads the notes at the end.

const called = new Set<string>()
subscribe('tracing:fastify.request.handler:start', (message) => {
  const { route } = message as { route: { method: string; url: string } }
  called.add(`${route.method} ${route.url}`)
})

afterAll(() => {
  const { testPath } = expect.getState()
  const folder = process.env.CALLED_ROUTES
  if (!folder || !testPath) return
  writeFileSync(
    join(folder, relative(join(import.meta.dirname, '..'), testPath).replaceAll(/[\\/]/g, '__')),
    [...called].join('\n'),
  )
})
