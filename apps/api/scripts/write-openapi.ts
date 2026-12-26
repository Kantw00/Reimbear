import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { loadConfig } from '../src/config.ts'
import { buildServer } from '../src/server.ts'

/** The OpenAPI document that the types of the web app are made from. */
export const COMMITTED = new URL('../../../packages/api-types/openapi.json', import.meta.url)

/**
 * The OpenAPI document of the server, with every route that a setting can add. The server is built and never listens.
 * Its settings are placeholders: it reaches no database, because the first query opens the first connection.
 */
export async function currentDocument(): Promise<object> {
  const app = await buildServer(
    loadConfig({
      PUBLIC_URL: 'https://reimbear.example',
      DATABASE_URL: 'postgres://reimbear_app@localhost/reimbear',
      AUTH_DATABASE_URL: 'postgres://reimbear_auth@localhost/reimbear',
      JOBS_DATABASE_URL: 'postgres://reimbear_jobs@localhost/reimbear',
      SECRET_KEY: Buffer.alloc(32).toString('base64'),
      SETUP_TOKEN: 'placeholder'.repeat(3),
      SMTP_URL: 'smtp://localhost',
      MAIL_FROM: 'reimbear@reimbear.example',
      SIGNUPS: 'open',
      FILES_DIR: tmpdir(),
      LOG_LEVEL: 'silent',
    }),
  )
  try {
    await app.ready()
    return app.swagger()
  } finally {
    await app.close()
  }
}

if (import.meta.main) await writeFile(COMMITTED, `${JSON.stringify(await currentDocument(), null, 2)}\n`)
