// Has the papers in `examples` read by the provider, with the key in ANTHROPIC_API_KEY, and says what came out otherwise
// than it has to. It costs less than a cent, so no test and no CI job runs it. Do it before a release that changes the
// instructions or the form of the answer: only the provider can say whether it takes them.
//
//   pnpm --filter @reimbear/reading try-examples [name of one ...]
import { readFile } from 'node:fs/promises'
import { inspect, isDeepStrictEqual } from 'node:util'
import { EXAMPLES, type Example } from '../examples/examples.ts'
import { createClaudeReader, estimateCost, type ReceiptFields, type Usage } from '../src/index.ts'

const names = process.argv.slice(2)
const chosen = EXAMPLES.filter(({ name }) => names.length === 0 || names.includes(name))
const apiKey = process.env.ANTHROPIC_API_KEY

/** What was read otherwise, or was not to be written down, one text for each. */
function wrongIn({ fields, never }: Example, read: ReceiptFields): string[] {
  const shown = (value: unknown) => inspect(value, { depth: null, breakLength: Number.POSITIVE_INFINITY })
  const all = JSON.stringify(read)
  // A ticket has no time of a purchase, and a dinner is no journey.
  const expected = { time: undefined, stay: undefined, journey: undefined, ...fields }
  return [
    ...Object.entries(expected)
      .filter(([name, value]) => !isDeepStrictEqual(read[name as keyof ReceiptFields], value))
      .map(([name, value]) => `${name}: ${shown(read[name as keyof ReceiptFields])}, and not ${shown(value)}`),
    ...never.filter((text) => all.includes(text)).map((text) => `"${text}" was written down`),
  ]
}

if (chosen.length === 0 || chosen.length < names.length) {
  console.error(`Usage: try-examples.ts [${EXAMPLES.map(({ name }) => name).join('|')} ...]`)
  process.exitCode = 2
} else if (!apiKey) {
  console.error('Put the key of the provider in ANTHROPIC_API_KEY.')
  process.exitCode = 2
} else {
  const reader = createClaudeReader({ apiKey })
  const today = new Date().toISOString().slice(0, 10)
  const used: Usage = { inputTokens: 0, outputTokens: 0 }
  for (const example of chosen) {
    const bytes = await readFile(new URL(`../examples/${example.name}.jpg`, import.meta.url))
    const result = await reader.read([{ bytes, mediaType: 'image/jpeg' }], { today })
    used.inputTokens += result.usage?.inputTokens ?? 0
    used.outputTokens += result.usage?.outputTokens ?? 0
    const wrong = result.ok ? wrongIn(example, result.fields) : [`not read: ${result.reason}`]
    console.log(`${wrong.length === 0 ? 'right' : 'WRONG'}  ${example.name}: ${example.paper}`)
    for (const each of wrong) console.log(`       ${each}`)
    if (result.usage) console.log(`       ${result.usage.inputTokens} tokens in, ${result.usage.outputTokens} out`)
    if (wrong.length > 0) process.exitCode = 1
  }
  console.log(`About ${estimateCost(used).amount} dollars`)
}
