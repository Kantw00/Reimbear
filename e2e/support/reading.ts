import { type FakeProvider, says, startFakeProvider } from '../../apps/api/test/support/reading-provider.ts'
import { topColour } from '../../apps/api/test/support/stripe.ts'
import { NOTHING_READ, RECEIPTS } from './receipts.ts'
import { SHOWN_RECEIPTS } from './shown-receipts.ts'

const RECEIPT_LIST = [...Object.values(RECEIPTS), ...Object.values(SHOWN_RECEIPTS)]

/**
 * Starts what stands in for the provider that reads receipts. It takes any key, and answers with what
 * `RECEIPTS` and `SHOWN_RECEIPTS` say of the receipt that it was sent. Nothing that the tests read reaches the internet.
 */
export async function startReading(): Promise<{ url: string; stop(): Promise<void> }> {
  const provider: FakeProvider = await startFakeProvider()
  provider.reply = (response) => {
    const { body } = provider.received.at(-1) ?? { body: '{}' }
    answer(body).then(
      (text) => says(text)(response),
      () => response.writeHead(500).end(),
    )
  }
  return { url: provider.url, stop: () => provider.close() }
}

type Request = { messages?: { content: string | { type: string; source?: { data: string } }[] }[] }

async function answer(body: string): Promise<string> {
  const content = (JSON.parse(body) as Request).messages?.[0]?.content
  const picture = Array.isArray(content) ? content.find(({ type }) => type === 'image')?.source : undefined
  // The test of a key sends no picture, and reads nothing of the answer.
  if (picture === undefined) return 'Hello'
  const colour = await topColour(Buffer.from(picture.data, 'base64'))
  const distance = (stripe: string) => {
    const wanted = [1, 3, 5].map((at) => Number.parseInt(stripe.slice(at, at + 2), 16))
    return wanted.reduce((sum, value, index) => sum + Math.abs(value - (colour[index] ?? 0)), 0)
  }
  const [nearest] = RECEIPT_LIST.toSorted((one, other) => distance(one.stripe) - distance(other.stripe))
  return JSON.stringify({ ...NOTHING_READ, ...nearest?.read })
}
