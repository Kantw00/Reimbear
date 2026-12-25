import { type FastifyReply, type FastifyRequest, type FastifyServerOptions, LogController } from 'fastify'
import type { Config } from './config.ts'

type LoggerOptions = Exclude<FastifyServerOptions['logger'], boolean | undefined>

/** These headers carry credentials and sessions. Their values are replaced wherever a log call includes headers. */
const REDACTED_HEADERS = ['authorization', 'cookie', 'set-cookie']

/** A `headers` object given to a log call directly, or one level down as in `{ response: { headers } }`. */
const REDACTED_PATHS = REDACTED_HEADERS.flatMap((header) => [`headers["${header}"]`, `*.headers["${header}"]`])

/** How many causes of an error are logged, so that a cause that leads back to its error cannot loop. */
const MAX_CAUSES = 5

type ErrorRecord = { type: string; message: string; stack?: string; code?: string; cause?: ErrorRecord }

/**
 * What the log keeps of an error: its type, message, code, stack and cause. Libraries attach requests, responses
 * and their headers to the errors they throw, so every other property is left out.
 */
function describeError(thrown: unknown, causesLeft = MAX_CAUSES): ErrorRecord {
  if (!(thrown instanceof Error)) {
    const isObject = (typeof thrown === 'object' && thrown !== null) || typeof thrown === 'function'
    return { type: typeof thrown, message: isObject ? 'A value that is not an error' : String(thrown) }
  }
  const { code, cause } = thrown as Error & { code?: unknown }
  return {
    type: thrown.constructor.name,
    message: thrown.message,
    ...(thrown.stack === undefined ? {} : { stack: thrown.stack }),
    ...(typeof code === 'string' ? { code } : {}),
    ...(cause === undefined || causesLeft === 0 ? {} : { cause: describeError(cause, causesLeft - 1) }),
  }
}

/**
 * What the log keeps of a request: its method, and the pattern of the route that it matched, such as
 * `/api/reports/:reportId`. The URL is left out, because its path names records and its query string can hold
 * tokens. A log call can also pass a request that Fastify did not make, which has no route.
 */
function describeRequest(request: Partial<Pick<FastifyRequest, 'method' | 'routeOptions'>>) {
  return { method: request.method, route: request.routeOptions?.url ?? 'unmatched' }
}

/** The options of Fastify's built-in logger, which writes to standard output unless a stream is given. */
export function loggerOptions(level: Config['logLevel'], stream?: NodeJS.WritableStream): LoggerOptions {
  return {
    level,
    // A line does not repeat the process id and the host name.
    base: null,
    redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
    // Fastify's types expect a stack in every error record, and a thrown value that is not an error has none.
    serializers: { req: describeRequest, err: describeError } as NonNullable<LoggerOptions['serializers']>,
    ...(stream === undefined ? {} : { stream }),
  }
}

/**
 * Decides what Fastify writes about a request: one line when it has finished, and no line that holds its URL.
 * Lines that Fastify writes about other matters keep their default.
 */
export class RequestLogController extends LogController {
  constructor() {
    super({ requestIdLogLabel: 'requestId' })
  }

  /** A request gets its line when it has finished, so nothing is written when it arrives. */
  override incomingRequest(): void {}

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply): void {
    if (error) reply.log.error({ err: error }, 'The response failed')
    reply.log.info(
      {
        ...describeRequest(request),
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime * 10) / 10,
      },
      'Request completed',
    )
  }

  /**
   * Fastify's own error handler receives the client errors, which the request line covers, and any error that the
   * server's error handler failed on, which must not be lost.
   */
  override defaultErrorLog(error: Error, _request: FastifyRequest, reply: FastifyReply): void {
    if (reply.statusCode >= 500) reply.log.error({ err: error }, 'The request failed')
  }

  /** The default line holds the URL. The request line says `unmatched` instead. */
  override routeNotFound(): void {}

  /** The default line holds the URL. */
  override replyAlreadySent(_error: Error, request: FastifyRequest, reply: FastifyReply): void {
    reply.log.warn({ req: request }, 'A reply was sent more than once')
  }

  /** The default line holds the URL. */
  override headersAlreadySent(_error: Error, request: FastifyRequest, reply: FastifyReply): void {
    reply.log.warn({ req: request }, 'The headers of the reply were already sent')
  }
}
