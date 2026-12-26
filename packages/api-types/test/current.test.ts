import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { currentTypes } from '../scripts/generate.mjs'

test('the committed types are those of the OpenAPI document', async () => {
  const committed = await readFile(new URL('../src/api.generated.ts', import.meta.url), 'utf8')
  // When this fails, run "pnpm generate" at the root of the repository.
  expect(await currentTypes()).toBe(committed)
})
