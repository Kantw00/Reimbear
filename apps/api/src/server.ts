import swagger from '@fastify/swagger'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'

/** The version of the API contract, which changes independently of the package version. */
const API_VERSION = '0.0.0'

/** Builds the server without starting it: the caller decides when it listens. */
export async function buildServer(config: Config): Promise<FastifyInstance> {
  const app = Fastify()

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Reimbear API', version: API_VERSION },
      servers: [{ url: config.publicUrl.origin }],
    },
  })

  app.get(
    '/api/health',
    {
      schema: {
        summary: 'Reports that the server is running',
        response: {
          200: {
            description: 'The server is running',
            type: 'object',
            required: ['status'],
            properties: { status: { type: 'string', enum: ['ok'] } },
          },
        },
      },
    },
    async () => ({ status: 'ok' }),
  )

  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  return app
}
