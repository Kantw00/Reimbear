import { readFile, writeFile } from 'node:fs/promises'
import openapiTypescript, { astToString } from 'openapi-typescript'

const DOCUMENT = new URL('../openapi.json', import.meta.url)
const TYPES = new URL('../src/api.generated.ts', import.meta.url)

/** The types that the generator makes of the committed OpenAPI document. */
export async function currentTypes() {
  return astToString(await openapiTypescript(JSON.parse(await readFile(DOCUMENT, 'utf8'))))
}

if (import.meta.main) await writeFile(TYPES, await currentTypes())
