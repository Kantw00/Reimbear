import helmet from '@fastify/helmet'
import type { FastifyInstance } from 'fastify'
import type { Deps } from '../deps.ts'
import { CONTENT_SECURITY_POLICY } from './headers.ts'
import { registerWebApp } from './web-app.ts'

/**
 * Adds the headers that protect every answer, and the web app when the server has it. It comes before the guard, so
 * that refusals carry the headers too.
 */
export async function registerSecurity(app: FastifyInstance, { config }: Deps): Promise<void> {
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: CONTENT_SECURITY_POLICY },
    referrerPolicy: { policy: 'no-referrer' },
    // For browsers that do not know `frame-ancestors`.
    frameguard: { action: 'deny' },
    // The proxy says it, because it is what ends TLS.
    hsts: false,
  })
  if (config.webRoot !== undefined) await registerWebApp(app, config.webRoot)
}
