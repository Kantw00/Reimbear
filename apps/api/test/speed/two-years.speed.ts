import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db } from '../../src/db/client.ts'
import { seedSession } from '../support/identity.ts'
import { createTestDatabase, type TestDatabase } from '../support/postgres.ts'
import { startTestServer } from '../support/server.ts'
import { type LargeCompany, seedTwoYears } from '../support/two-years.ts'
import { changesOf } from './changes.ts'
import { NOT_MEASURED, type Read, readsOf, type Who } from './reads.ts'

// How long the server takes for what a person waits for, in a company of fifty people after two years, or of two hundred
// with `SPEED_PEOPLE=200`. The database runs on this machine and keeps nothing on a disk, and there is no network in
// between: these are the times of the queries and of the code.

/** In milliseconds, for the median. The worst of a machine that does other things says little. */
const READ_LIMIT = 300
const CHANGE_LIMIT = 2000
const TIMES = 10
const PEOPLE = process.env.SPEED_PEOPLE === '200' ? 200 : 50

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let company: LargeCompany
let cookies: Record<Who, string>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  company = await seedTwoYears(superDb, PEOPLE)
  const cookieOf = async (who: Who) => (await seedSession(superDb, company[who], 'password+totp')).cookie
  cookies = {
    admin: await cookieOf('admin'),
    accountant: await cookieOf('accountant'),
    manager: await cookieOf('manager'),
    employee: await cookieOf('employee'),
  }
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

async function ask(who: Who, method: string, url: string, body?: object) {
  const start = performance.now()
  const answer = await server.call(method, url, { cookie: cookies[who], company: company.id, body })
  return { ms: performance.now() - start, answer }
}

type Measured = { name: string; who: Who; median: number; worst: number; kilobytes: number }

function measured(name: string, who: Who, times: readonly number[], bytes: number): Measured {
  const sorted = [...times].sort((a, b) => a - b)
  const median = ((sorted[TIMES / 2 - 1] ?? 0) + (sorted[TIMES / 2] ?? 0)) / 2
  return { name, who, median, worst: sorted.at(-1) ?? 0, kilobytes: bytes / 1024 }
}

/** Prints the slowest first, and returns those above the limit. */
function report(title: string, rows: readonly Measured[], limit: number): string[] {
  const lines = [...rows]
    .sort((a, b) => b.median - a.median)
    .map(({ name, who, median, worst, kilobytes }) =>
      [
        median.toFixed(0).padStart(8),
        worst.toFixed(0).padStart(8),
        kilobytes.toFixed(0).padStart(6),
        who.padEnd(10),
        name,
      ].join('  '),
    )
  console.log(`\n${title}\n  median     worst    KiB  as          what\n${lines.join('\n')}\n`)
  return rows.filter(({ median }) => median > limit).map(({ name, who }) => `${name} as ${who}`)
}

type Named = Read & { name: string }

/** The second page of a list and the last one, beside the first. */
async function withLaterPages(read: Read): Promise<Named[]> {
  const name = read.url.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '…')
  const pages: Named[] = [{ ...read, name }]
  let next: string | null = null
  do {
    const { answer } = await ask(read.who, 'GET', pages.at(-1)?.url ?? '')
    next = read.isList ? answer.json<{ next: string | null }>().next : null
    if (next !== null) {
      const url = `${read.url}${read.url.includes('?') ? '&' : '?'}before=${encodeURIComponent(next)}`
      pages.push({ ...read, url, name: `${name}, page ${pages.length + 1}` })
    }
  } while (next !== null)
  return pages.filter((_, index) => index < 2 || index === pages.length - 1)
}

test('every GET of the web app is measured', async () => {
  const folder = join(import.meta.dirname, '..', '..', '..', 'web', 'src')
  const asked = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|pages\/dev\//.test(file))
    .flatMap((file) =>
      [...readFileSync(join(folder, file), 'utf8').matchAll(/'(\/api\/[^']*)'/g)].map(([, url]) => url),
    )
  const known = new Set([...(await readsOf(superDb, company)).map(({ route }) => route), ...NOT_MEASURED])
  // The web app also names the routes of changes: only what the server answers to a GET counts.
  const reads = asked.filter(
    (url) => url && server.app.hasRoute({ method: 'GET', url: url.replaceAll(/\{(\w+)\}/g, ':$1') }),
  )
  expect([...new Set(reads)].filter((url) => !known.has(url ?? ''))).toEqual([])
})

test(`a read takes at most ${READ_LIMIT} ms`, async () => {
  const reads: Named[] = []
  for (const read of await readsOf(superDb, company)) reads.push(...(await withLaterPages(read)))
  const times = new Map(reads.map((read) => [read, [] as number[]]))
  const sizes = new Map<Named, number>()
  // Round after round, so that a busy moment of the machine does not fall on one route. The first one counts for nothing.
  for (let round = 0; round <= TIMES; round += 1) {
    for (const read of reads) {
      const { ms, answer } = await ask(read.who, 'GET', read.url)
      expect(answer.statusCode, `${read.url} as ${read.who}: ${answer.body.slice(0, 200)}`).toBe(200)
      sizes.set(read, answer.rawPayload.length)
      if (round > 0) times.get(read)?.push(ms)
    }
  }
  const rows = reads.map((read) => measured(read.name, read.who, times.get(read) ?? [], sizes.get(read) ?? 0))
  expect(report('Reads, in milliseconds', rows, READ_LIMIT)).toEqual([])
})

test(`a change of many takes at most ${CHANGE_LIMIT} ms`, async () => {
  const rows: Measured[] = []
  for (const { name, who, prepare } of changesOf(superDb, company)) {
    const times: number[] = []
    for (let time = 0; time < TIMES; time += 1) {
      const { url, body, isDone } = await prepare()
      const { ms, answer } = await ask(who, 'POST', url, body)
      const result = { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
      expect(isDone(result), `${name}: ${answer.body.slice(0, 500)}`).toBe(true)
      times.push(ms)
    }
    rows.push(measured(name, who, times, 0))
  }
  expect(report('Changes, in milliseconds', rows, CHANGE_LIMIT)).toEqual([])
})
