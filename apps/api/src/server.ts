import { randomUUID } from 'node:crypto'
import { type IncomingMessage, ServerResponse, STATUS_CODES } from 'node:http'
import type { Socket } from 'node:net'
import { extname } from 'node:path'
import cookie from '@fastify/cookie'
import swagger from '@fastify/swagger'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { registerAbout } from './about.ts'
import { registerAccessRules } from './auth/access.ts'
import { API_PREFIX, GUARD_REFUSALS, registerGuard } from './auth/guard.ts'
import { sessionRoutes } from './auth/routes.ts'
import { providerRoutes } from './auth/sso/provider-routes.ts'
import { ssoRoutes } from './auth/sso/routes.ts'
import { samlRoutes } from './auth/sso/saml-routes.ts'
import { registerBusiness } from './business/register.ts'
import { companyRoutes } from './companies/routes.ts'
import { type Config, DEFAULT_FILES_DIR } from './config.ts'
import { closeDeps, createDeps, type Deps } from './deps.ts'
import { ApiError, refusal, SSO_REFUSALS } from './errors.ts'
import { makeFilesFolder } from './files/disk.ts'
import { loggerOptions, RequestLogController } from './logging.ts'
import { registerAccountEvents } from './security/account-events.ts'
import { PROTECTIVE_HEADERS } from './security/headers.ts'
import { registerSecurity } from './security/register.ts'
import { createValidatorCompiler } from './validation.ts'

/** The version of the API contract, which changes independently of the package version. */
const API_VERSION = '0.0.0'

const BODY_LIMIT_BYTES = 1_048_576

/** An installation runs the image, which holds the built code. Only development runs the source. */
const isBuilt = extname(import.meta.filename) === '.js'

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps
  }
}

/** Every code that `answerError` gives by itself. */
const SERVER_REFUSALS = ['INVALID_REQUEST', 'BODY_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE', 'SERVER_ERROR'] as const

type ServerRefusal = (typeof SERVER_REFUSALS)[number]

/**
 * What to answer when Fastify itself refused a request, such as one that does not match its schema. The status of any
 * other error is not ours to repeat: libraries throw errors that carry the status of another server.
 */
function requestRefusal(error: unknown): ApiError | undefined {
  if (!(error instanceof Error)) return undefined
  const { code, statusCode } = error as { code?: unknown; statusCode?: unknown }
  if (typeof code !== 'string' || !code.startsWith('FST_ERR_')) return undefined
  if (typeof statusCode !== 'number' || statusCode >= 500) return undefined
  const refuse = (status: number, reason: ServerRefusal) => new ApiError(status, reason)
  if (statusCode === 413) return refuse(413, 'BODY_TOO_LARGE')
  if (statusCode === 415) return refuse(415, 'UNSUPPORTED_MEDIA_TYPE')
  return refuse(400, 'INVALID_REQUEST')
}

/**
 * Answers a request that failed. A refusal is written for the client: its code and what goes with it. Anything else is
 * unexpected. Its message can hold connection details or other secrets, so it is logged, and answered with a fixed body
 * and the id of the request, which finds the error in the log.
 */
function answerError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const known = error instanceof ApiError ? error : requestRefusal(error)
  // The guard does this for the API, but a request that the router refuses never reaches it.
  reply.header('cache-control', 'no-store')
  // The schema that a route declares for an answer would leave out what it does not name, such as `retryAfter`.
  reply.type('application/json; charset=utf-8').serializer(JSON.stringify)
  if (known) {
    const { statusCode, code, extra } = known
    if (typeof extra.retryAfter === 'number') reply.header('retry-after', extra.retryAfter)
    reply.code(statusCode).send({ code, ...extra })
    return
  }

  request.log.error({ err: error }, 'The request failed')
  const code: ServerRefusal = 'SERVER_ERROR'
  reply.code(500).send({
    statusCode: 500,
    code,
    error: STATUS_CODES[500],
    message: 'The server could not complete the request',
    requestId: request.id,
  })
}

/**
 * A response that has the protective headers, and that no cache keeps when the request is for the API, before anything
 * reads the request. Node and Fastify answer some requests before any hook: one without a host, one whose address
 * cannot be decoded, or one that arrives while the server closes.
 */
class ProtectedResponse<Request extends IncomingMessage> extends ServerResponse<Request> {
  constructor(...args: ConstructorParameters<typeof ServerResponse<Request>>) {
    super(...args)
    for (const [name, value] of Object.entries(PROTECTIVE_HEADERS)) this.setHeader(name, value)
    if (args[0].url?.startsWith(API_PREFIX)) this.setHeader('cache-control', 'no-store')
  }
}

/** The status of the errors of Node's parser that are not answered with 400. */
const UNREADABLE_STATUSES: Readonly<Record<string, number>> = {
  ERR_HTTP_REQUEST_TIMEOUT: 408,
  HPE_HEADER_OVERFLOW: 431,
}

/**
 * Answers a request that Node could not read, such as one with an unknown method, and ends the connection. There is no
 * request and no response, so the answer is written as text. Its address is not known either: no cache keeps it,
 * whatever the address was.
 */
function answerUnreadable({ code }: { code: string }, socket: Socket): void {
  const status = UNREADABLE_STATUSES[code] ?? 400
  const refused: ServerRefusal = 'INVALID_REQUEST'
  const body = JSON.stringify({ code: refused })
  const head = [
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}`,
    ...Object.entries(PROTECTIVE_HEADERS).map(([name, value]) => `${name}: ${value}`),
    'Cache-Control: no-store',
    'Connection: close',
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body)}`,
  ]
  if (socket.writable) socket.write(`${head.join('\r\n')}\r\n\r\n${body}`)
  socket.destroy()
}

/**
 * Builds the server without starting it: the caller decides when it listens. It opens no connection to the database
 * before a request needs one, and closing it closes them. It starts no background work.
 *
 * It throws when files could not be kept, or would be opened beside the secrets of the server.
 */
export async function buildServer(
  config: Config,
  options: { logStream?: NodeJS.WritableStream; resolveTxt?: Deps['resolveTxt']; lookup?: Deps['lookup'] } = {},
): Promise<FastifyInstance> {
  if (isBuilt && config.previewSocket === null) {
    throw new Error('PREVIEW_SOCKET is required: files are opened in the server itself for development only')
  }
  await makeFilesFolder(config.filesDir, { withParents: config.filesDir === DEFAULT_FILES_DIR })

  const requestLog = new RequestLogController()
  const app: FastifyInstance = Fastify({
    logger: loggerOptions(config.logLevel, options.logStream),
    logController: requestLog,
    // A client quotes this id to report a server error, so it names one request, even after a restart.
    genReqId: () => randomUUID(),
    bodyLimit: BODY_LIMIT_BYTES,
    // A HEAD beside each GET would be a route that nobody declared, with a rate limit counted apart from its GET.
    exposeHeadRoutes: false,
    // X-Forwarded-For names the client only when one of these addresses sent the request.
    ...(config.trustedProxies.length > 0 ? { trustProxy: config.trustedProxies } : {}),
    // A request that the router refuses, such as one whose URL cannot be decoded, reaches no route and no hook.
    // It is answered and logged like any other.
    frameworkErrors: (error, request, reply) => {
      reply.raw.once('finish', () => requestLog.requestCompleted(null, request, reply))
      answerError(error, request, reply)
    },
    http: { ServerResponse: ProtectedResponse },
    clientErrorHandler: (error, socket) => {
      // The client has left, so there is nobody to answer.
      if (error.code === 'ECONNRESET' || socket.destroyed) return
      requestLog.clientError(app.log, app, error, 'error')
      answerUnreadable(error, socket)
    },
  })

  app.setValidatorCompiler(await createValidatorCompiler())

  // Fastify reads text/plain by default. No route takes it, so it is refused like any other unknown type.
  app.removeContentTypeParser('text/plain')

  // This handler is set before any route or plugin, so that all of them inherit it.
  app.setErrorHandler(answerError)

  if (config.publicUrl.protocol === 'http:') {
    app.log.warn('PUBLIC_URL does not use https: anyone on the network can read passwords and take over sessions')
  }

  if (config.previewSocket === null) {
    app.log.warn('PREVIEW_SOCKET is not set: files are opened in a child of the server, for development only')
  }

  const deps = createDeps(config, app.log, options)
  app.decorate('deps', deps)
  app.addHook('onClose', () => closeDeps(deps))

  registerAccessRules(app)
  await registerSecurity(app, deps)
  await app.register(cookie)
  registerGuard(app, deps)

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Reimbear API', version: API_VERSION },
      servers: [{ url: config.publicUrl.origin }],
      components: {
        schemas: {
          GuardRefusal: refusal(...GUARD_REFUSALS, ...SERVER_REFUSALS),
          SsoRefusal: refusal(...SSO_REFUSALS),
        },
      },
    },
  })

  app.get(
    '/api/health',
    {
      config: { access: 'public' },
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

  registerAbout(app, config)

  app.get('/api/openapi.json', { config: { access: 'public' }, schema: { hide: true } }, async () => app.swagger())

  await companyRoutes(app, deps)
  await sessionRoutes(app, deps)
  await providerRoutes(app, deps)
  await ssoRoutes(app, deps)
  await samlRoutes(app, deps)
  registerAccountEvents(deps)
  await registerBusiness(app, deps)

  return app
}
