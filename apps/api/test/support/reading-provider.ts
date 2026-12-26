import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ReceiptFields } from '@reimbear/reading'

export type Received = { headers: IncomingHttpHeaders; body: string }

/** What the provider does with one request. */
export type Reply = (response: ServerResponse) => void

/** A provider on loopback that records what it is sent. `reply` answers every request until another takes its place. */
export type FakeProvider = { url: string; received: Received[]; reply: Reply; close(): Promise<void> }

export async function startFakeProvider(): Promise<FakeProvider> {
  const received: Received[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') })
      provider.reply(response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const provider: FakeProvider = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    reply: reads(),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  return provider
}

const json = (status: number, body: unknown): Reply => {
  return (response) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
}

/** An error of the API: https://platform.claude.com/docs/en/api/errors */
export const fails = (status: number): Reply =>
  json(status, { type: 'error', error: { type: 'api_error', message: 'No.' }, request_id: 'req_test' })

const sure = <T>(value: T) => ({ value, certain: true })

/** A lunch of CHF 46.50 on 24 December 2026, of which CHF 3.48 is VAT at 8.1%: 46.50 x 8.1 / 108.1 = 3.48. */
const LUNCH = {
  is_receipt: true,
  country: sure('CH'),
  merchant: sure('Café du Port'),
  merchant_latin: null,
  date_printed: '24.12.2026',
  date: sure('2026-12-24'),
  month_day: null,
  currency: sure('CHF'),
  total: sure('46.50'),
  taxes: sure([{ label: 'TVA', rate: '8.1', amount: '3.48' }]),
  tip: sure('0'),
  kind: sure('meal'),
  language: 'fr',
}

/** The same lunch, as it is kept. */
export const LUNCH_FIELDS: ReceiptFields = {
  country: sure('CH'),
  merchant: sure('Café du Port'),
  merchantLatin: null,
  datePrinted: '24.12.2026',
  date: sure('2026-12-24'),
  currency: sure('CHF'),
  total: sure(4650),
  taxes: sure([{ label: 'TVA', rate: 810, amount: 348 }]),
  tip: sure(0),
  kind: sure('meal'),
  language: 'fr',
}

/** What every answer of this provider is billed: 1,480 tokens. */
export const USAGE = { input_tokens: 1300, output_tokens: 180 }

/** Reads the lunch, with these fields in place of its own. */
export const reads = (changes: object = {}): Reply => says(JSON.stringify({ ...LUNCH, ...changes }))

export const says = (text: string, usage: object = USAGE): Reply =>
  json(200, {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage,
  })
