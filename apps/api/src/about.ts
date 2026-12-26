import type { FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import { VERSION } from './version.ts'

/** What runs here, and where its source code is: the licence gives everyone who uses the server a right to it. */
export function registerAbout(app: FastifyInstance, { sourceUrl }: Pick<Config, 'sourceUrl'>): void {
  app.get(
    '/api/about',
    {
      config: { access: 'public' },
      schema: {
        summary: 'Gives the version of Reimbear and the address of its source code',
        response: {
          200: {
            description: 'What runs on this server',
            type: 'object',
            required: ['version', 'sourceUrl'],
            properties: {
              version: { type: 'string' },
              sourceUrl: { description: 'The source code of this version', type: 'string' },
            },
          },
        },
      },
    },
    async () => ({ version: VERSION, sourceUrl }),
  )
}
