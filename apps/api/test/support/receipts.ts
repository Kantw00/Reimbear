import { createHash, randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { LightMyRequestResponse } from 'fastify'
import sharp from 'sharp'
import type { Db } from '../../src/db/client.ts'
import { receipt } from '../../src/db/expense-schema.ts'
import { newObjectKey } from '../../src/files/store.ts'
import type { Attempt } from '../../src/jobs/queue.ts'
import type { Call } from './server.ts'

/** A person as a test acts for them: who they are, and in which company. */
export type Someone = { id: string; cookie: string; company: string }

/** Sends a receipt as the web app does. `id` is new unless it is given. */
export async function sendReceipt(
  call: Call,
  person: Someone,
  body: unknown,
  options: { id?: string; name?: string; type?: string } = {},
): Promise<{ id: string; answer: LightMyRequestResponse }> {
  const { id = randomUUID(), name = 'lunch.jpg', type = 'application/octet-stream' } = options
  const answer = await call('POST', `/api/receipts?${new URLSearchParams({ id, name })}`, {
    ...person,
    body,
    headers: { 'content-type': type },
  })
  return { id, answer }
}

/** A photo of nothing in particular, unlike any other one. */
export async function photo(width = 300, height = 200): Promise<Buffer> {
  const noise = { type: 'gaussian' as const, mean: 128, sigma: 30 }
  return await sharp({ create: { width, height, channels: 3, background: '#808080', noise } })
    .withExifMerge({ IFD0: { ImageDescription: randomUUID() } })
    .jpeg({ quality: 95 })
    .toBuffer()
}

/** Adds the row of a receipt whose file was never stored. Returns its id. */
export async function seedReceipt(
  superDb: Db,
  companyId: string,
  ownerId: string,
  input: Partial<typeof receipt.$inferInsert> = {},
): Promise<string> {
  const id = input.id ?? randomUUID()
  await superDb.insert(receipt).values({
    id,
    companyId,
    ownerId,
    originalName: 'lunch.jpg',
    mediaType: 'image/jpeg',
    byteSize: 1_000,
    sha256: createHash('sha256').update(id).digest(),
    objectKey: newObjectKey(companyId),
    ...input,
  })
  return id
}

/** The files in a folder, at any depth. */
export function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

/** One run of a job, the first unless `last` says that no other follows. */
export function attempt(options: { last?: boolean } = {}): Attempt {
  const last = options.last ?? false
  return { number: last ? 4 : 1, last, signal: new AbortController().signal }
}
