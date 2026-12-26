import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { COMMITTED, currentDocument } from '../scripts/write-openapi.ts'

test('the committed OpenAPI document is the one the server produces', async () => {
  // When this fails, run "pnpm generate" at the root of the repository.
  expect(JSON.parse(await readFile(COMMITTED, 'utf8'))).toEqual(await currentDocument())
})
