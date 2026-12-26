import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Received = { method: string; path: string; headers: IncomingHttpHeaders; body: string }

/** What the provider does with one request. The last reply of a list answers every request after it. */
export type Reply = (response: ServerResponse) => void

export type Provider = { url: string; received: Received[]; close(): Promise<void> }

/** Starts a server on loopback that plays the provider and records what it is sent. */
export async function startProvider(...replies: Reply[]): Promise<Provider> {
  const received: Received[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const reply = replies[Math.min(received.length, replies.length - 1)]
      received.push({
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      })
      reply?.(response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Reply {
  return (response) => {
    response.writeHead(status, { 'content-type': 'application/json', ...headers })
    response.end(JSON.stringify(body))
  }
}

/** A complete message of the Messages API: https://platform.claude.com/docs/en/api/messages */
export function message(text: string | null, stopReason = 'end_turn', more: Record<string, unknown> = {}): Reply {
  return json(200, {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: text === null ? [] : [{ type: 'text', text, citations: null }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 180 },
    ...more,
  })
}

/** A refusal before any output: https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback */
export function refusal(category: string | null): Reply {
  return message(null, 'refusal', {
    stop_details: { type: 'refusal', category, explanation: null },
    usage: { input_tokens: 1200, output_tokens: 0 },
  })
}

/**
 * An error of the API: https://platform.claude.com/docs/en/api/errors
 * The short delay keeps the retries of the tests fast.
 */
export function failure(
  status: number,
  type: string,
  options: { code?: string; retryAfter?: string; text?: string } = {},
): Reply {
  const details = options.code === undefined ? {} : { details: { error_code: options.code } }
  return json(
    status,
    {
      type: 'error',
      error: { type, message: options.text ?? 'The provider says no.', ...details },
      request_id: 'req_test',
    },
    options.retryAfter === undefined ? { 'retry-after-ms': '1' } : { 'retry-after': options.retryAfter },
  )
}

/** A provider that takes the request and never answers. */
export const silence: Reply = () => {}

export const page: Reply = (response) => {
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end('<html>Please sign in to the network</html>')
}

export const brokenJson: Reply = (response) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end('{"id": "msg_test", "content": [')
}

const startAnswer = (response: ServerResponse) => {
  response.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' })
  response.write('{"id": "msg_test", "content": [')
}

/** The connection is lost while the answer arrives. */
export const halfAnAnswer: Reply = (response) => {
  startAnswer(response)
  setTimeout(() => response.destroy(), 10)
}

/** An answer that starts, and of which the rest never comes. */
export const endlessAnswer: Reply = startAnswer

export function redirect(location: string): Reply {
  return (response) => {
    response.writeHead(307, { location })
    response.end()
  }
}
