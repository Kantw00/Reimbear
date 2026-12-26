import { randomUUID } from 'node:crypto'
import { STATUS_CODES } from 'node:http'
import swagger from '@fastify/swagger'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import type { Config } from './config.ts'
import { loggerOptions, RequestLogController } from './logging.ts'

/** The version of the API contract, which changes independently of the package version. */
const API_VERSION = '0.0.0'

/**
 * The HTTP status that a thrown value asks for, read as Fastify reads it. Only an error that names a client error
 * status (4xx) or a server error status (5xx) is given it. Anything else is an unexpected failure: 500.
 */
function statusOf(thrown: unknown): number {
  if (!(thrown instanceof Error)) return 500
  const { statusCode, status } = thrown as { statusCode?: unknown; status?: unknown }
  for (const candidate of [statusCode, status]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599) {
      return candidate
    }
  }
  return 500
}

/**
 * Answers a request that failed. The message of an unexpected error can hold connection details or other secrets,
 * so a server error is logged, and answered with a fixed body and the id of the request, which finds the error in
 * the log. A client error (validation, not found...) is written for the client and keeps its detail.
 */
function answerError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const statusCode = statusOf(error)
  reply.code(statusCode)
  if (statusCode < 500) {
    reply.send(error)
    return
  }

  request.log.error({ err: error }, 'The request failed')
  reply.send({
    statusCode,
    error: STATUS_CODES[statusCode] ?? STATUS_CODES[500],
    message: 'The server could not complete the request',
    requestId: request.id,
  })
}

/** Builds the server without starting it: the caller decides when it listens. */
export async function buildServer(
  config: Config,
  options: { logStream?: NodeJS.WritableStream } = {},
): Promise<FastifyInstance> {
  const requestLog = new RequestLogController()
  const app = Fastify({
    logger: loggerOptions(config.logLevel, options.logStream),
    logController: requestLog,
    // A client quotes this id to report a server error, so it names one request, even after a restart.
    genReqId: () => randomUUID(),
    // X-Forwarded-For names the client only when one of these addresses sent the request.
    ...(config.trustedProxies.length > 0 ? { trustProxy: config.trustedProxies } : {}),
    // A request that the router refuses, such as one whose URL cannot be decoded, reaches no route and no hook.
    // It is answered and logged like any other.
    frameworkErrors: (error, request, reply) => {
      reply.raw.once('finish', () => requestLog.requestCompleted(null, request, reply))
      answerError(error, request, reply)
    },
  })

  // This handler is set before any route or plugin, so that all of them inherit it.
  app.setErrorHandler(answerError)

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
