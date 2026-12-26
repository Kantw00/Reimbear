import { type Dirent, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { API_PREFIX } from '../auth/guard.ts'
import { ApiError, refusal } from '../errors.ts'

const INDEX = 'index.html'

/** The build gives each file of this folder a name that changes with its content. */
const ASSETS = 'assets/'

/** Why a file is not sent although it exists: the request sets a condition or asks for a part that it cannot meet. */
const UNMET_REQUESTS: ReadonlyMap<number, string> = new Map([
  [412, 'PRECONDITION_FAILED'],
  [416, 'RANGE_NOT_SATISFIABLE'],
])

/**
 * Serves the built web app, which a folder holds. The address of a page is known to the web app only, so every address
 * that names no file gets its one page, and the API keeps its own refusals.
 */
export async function registerWebApp(app: FastifyInstance, root: string): Promise<void> {
  const files = filesIn(root)
  // Without its own routes, which would not declare their access.
  await app.register(fastifyStatic, { root, serve: false, cacheControl: false })

  app.get<{ Params: { '*': string } }>(
    '/*',
    {
      config: { access: 'public' },
      schema: {
        hide: true,
        response: Object.fromEntries([...UNMET_REQUESTS].map(([status, code]) => [status, refusal(code)])),
      },
      errorHandler: refuseUnmetRequest,
    },
    async (request, reply) => {
      const path = request.params['*']
      if (`/${path}`.startsWith(API_PREFIX)) throw new ApiError(404, 'NOT_FOUND')
      // An address is only ever compared with the names of the files, so none can lead out of the folder.
      const file = files.has(path) ? path : INDEX
      const isKept = file.startsWith(ASSETS)
      reply.header('cache-control', isKept ? 'public, max-age=31536000, immutable' : 'no-cache')
      return reply.sendFile(file)
    },
  )
}

/**
 * The sender of files reports a condition or a range that cannot be met as an error of its own. It is a refusal, not a
 * failure of the server. What is thrown here goes to the error handler of the server, which answers every error.
 */
function refuseUnmetRequest(error: Error, _request: FastifyRequest, reply: FastifyReply): never {
  const { statusCode = 500, headers } = error as { statusCode?: number; headers?: Record<string, string> }
  const code = UNMET_REQUESTS.get(statusCode)
  if (code === undefined) throw error
  // The length of the file, with which the client can ask for a range that exists.
  const length = headers?.['Content-Range']
  if (length !== undefined) reply.header('content-range', length)
  throw new ApiError(statusCode, code)
}

/** The files of the web app, by their path from its folder. They do not change while the server runs. */
function filesIn(root: string): ReadonlySet<string> {
  let entries: Dirent[]
  try {
    entries = readdirSync(root, { recursive: true, withFileTypes: true })
  } catch (error) {
    throw new Error('WEB_ROOT cannot be read', { cause: error })
  }
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll(sep, '/'))
  if (!files.includes(INDEX)) throw new Error(`WEB_ROOT holds no ${INDEX}, so it is not the built web app`)
  return new Set(files)
}
