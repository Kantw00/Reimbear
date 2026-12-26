import { type FastifyReply, type FastifyRequest, type FastifyServerOptions, LogController } from 'fastify'
import type { Config } from './config.ts'

type LoggerOptions = Exclude<FastifyServerOptions['logger'], boolean | undefined>

/**
 * These headers carry credentials and sessions, so their values are never written to the log. A name is recognised
 * however it is capitalised: incoming headers are lower-case, and code that sends a request writes `Authorization`.
 */
const CREDENTIAL_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie'])

const LONGEST_CREDENTIAL_HEADER = Math.max(...[...CREDENTIAL_HEADERS].map((header) => header.length))

/** Every one of these header names holds one of these words, so a line without them needs no closer look. */
const CREDENTIAL_HINT = /authorization|cookie/i

const REDACTED = '[redacted]'

/** What an argument of a log call becomes when it cannot be checked for these headers. */
const UNCHECKED = '[left out: it cannot be turned into JSON]'

function namesCredentials(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= LONGEST_CREDENTIAL_HEADER &&
    CREDENTIAL_HEADERS.has(value.toLowerCase())
  )
}

/**
 * Replaces the values of these headers throughout a value that was parsed from JSON, changing it in place, and
 * says whether it replaced any. Such a value is a tree, so this reaches every depth without meeting a cycle.
 *
 * A value is recognised in two places: under a key that is one of these names, and in a list just after one of
 * these names, which covers lists of names and values in turn (Node's `rawHeaders`) and lists of pairs.
 */
function redactCredentials(node: unknown): boolean {
  let redacted = false
  if (Array.isArray(node)) {
    let followsName = false
    for (const [index, item] of node.entries()) {
      if (followsName) {
        node[index] = REDACTED
        redacted = true
      } else if (redactCredentials(item)) {
        redacted = true
      }
      // Decided on what the list held, not on what was just put in its place: a client chooses its header values,
      // and one that reads like a name must not hide the name that comes after it.
      followsName = namesCredentials(item)
    }
  } else if (typeof node === 'object' && node !== null) {
    const fields = node as Record<string, unknown>
    for (const key of Object.keys(fields)) {
      if (namesCredentials(key)) {
        fields[key] = REDACTED
        redacted = true
      } else if (redactCredentials(fields[key])) {
        redacted = true
      }
    }
  }
  return redacted
}

/**
 * Takes the values of these headers out of a finished log line. Every line passes through here just before it is
 * written, whichever logger made it, so this sees what will be written and nothing else: the fields of the log
 * call, the fields that a child logger adds, and what serializers and `toJSON` methods returned.
 *
 * A line that cannot be checked is replaced: a line is never written unchecked.
 */
export function withoutCredentials(line: string): string {
  if (!CREDENTIAL_HINT.test(line)) return line
  try {
    const record: unknown = JSON.parse(line)
    redactCredentials(record)
    return `${JSON.stringify(record)}\n`
  } catch {
    const record = {
      level: 50,
      time: Date.now(),
      msg: 'A log line could not be checked for credentials and was left out',
    }
    return `${JSON.stringify(record)}\n`
  }
}

/**
 * An object given to a log call after its message is written into the message, where it is text and no longer
 * has keys to recognise. It is checked here, before that, and replaced by a redacted copy when it holds any of
 * these headers. Otherwise it is passed on as it is, so that an error or a date is still written as its text.
 */
function withoutCredentialsInArgument(argument: unknown): unknown {
  if (typeof argument !== 'object' || argument === null) return argument
  try {
    const copy: unknown = JSON.parse(JSON.stringify(argument))
    return redactCredentials(copy) ? copy : argument
  } catch {
    return UNCHECKED
  }
}

const hooks: NonNullable<LoggerOptions['hooks']> = {
  logMethod(args, method) {
    // The first argument is the message, or the fields of the line, which are checked when the line is written.
    const checked = args.map((argument, index) => (index === 0 ? argument : withoutCredentialsInArgument(argument)))
    method.apply(this, checked as typeof args)
  },
  streamWrite: withoutCredentials,
}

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
    // No line holds the value of a header that carries credentials.
    hooks,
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
