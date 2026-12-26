import { createHash, createHmac, randomUUID } from 'node:crypto'
import { and, asc, eq, gte, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type AuditEvent, createAuditLog } from '../src/audit/log.ts'
import { deriveKey } from '../src/crypto/secrets.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf, countEvents, rawRows } from './support/rows.ts'
import { key as masterKey } from './valid-env.ts'

const A = '0193b3a0-7c1e-7000-8000-00000000000a'
const B = '0193b3a0-7c1e-7000-8000-00000000000b'
const C = '0193b3a0-7c1e-7000-8000-00000000000c'
const ACTOR = '0193b3a0-7c1e-7000-8000-0000000000a1'
const FIRST_PREV_HASH = '0'.repeat(64)

const audit = createAuditLog(masterKey)
const eventC: AuditEvent = { companyId: C, actorId: ACTOR, action: 'member.invited' }

type StoredEvent = typeof auditEvent.$inferSelect

let database: TestDatabase
let db: Db
let superDb: Db

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
  await record(A, 3)
  await record(B, 2)
})

afterAll(async () => {
  await Promise.all([db, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

/** Records `count` events for the company, in one transaction, and returns the company. */
async function record(companyId: string, count: number, event: Partial<AuditEvent> = {}): Promise<string> {
  await withCompany(db, companyId, async (tx) => {
    for (let i = 0; i < count; i++) {
      await audit.recordEvent(tx, { companyId, actorId: ACTOR, action: 'member.invited', ...event })
    }
  })
  return companyId
}

function verify(companyId: string) {
  return withCompany(db, companyId, (tx) => audit.verifyLog(tx))
}

/** The events of a company as they are stored, read by the superuser. */
function storedEvents(companyId: string): Promise<StoredEvent[]> {
  return superDb.select().from(auditEvent).where(eq(auditEvent.companyId, companyId)).orderBy(asc(auditEvent.seq))
}

/**
 * What is hashed for an event, written out by hand with the keys in order. It equals the canonical JSON only when
 * `data` is empty or has a single key, which is the case wherever the tests use it.
 */
function hashedText(prevHash: string, event: StoredEvent): string {
  const body = JSON.stringify({
    action: event.action,
    actorId: event.actorId,
    companyId: event.companyId,
    data: event.data,
    occurredAt: event.occurredAt.toISOString(),
    seq: event.seq,
    targetId: event.targetId,
    v: 1,
  })
  return `${prevHash}\n${body}`
}

/**
 * Does what someone could do who writes to the database, knows how the chain is built and has no key: changes one
 * event, then computes again its hash and every later one, with plain SHA-256.
 */
async function rewriteWithUnkeyedHashes(superuser: Db, companyId: string, seq: number): Promise<void> {
  const one = (other: number) => and(eq(auditEvent.companyId, companyId), eq(auditEvent.seq, other))
  await superuser.update(auditEvent).set({ action: 'rewritten' }).where(one(seq))
  const [before] = await superuser
    .select()
    .from(auditEvent)
    .where(one(seq - 1))
  let prevHash = before?.hash ?? FIRST_PREV_HASH
  const later = await superuser
    .select()
    .from(auditEvent)
    .where(and(eq(auditEvent.companyId, companyId), gte(auditEvent.seq, seq)))
    .orderBy(asc(auditEvent.seq))
  for (const event of later) {
    const hash = createHash('sha256').update(hashedText(prevHash, event)).digest('hex')
    await superuser.update(auditEvent).set({ prevHash, hash }).where(one(event.seq))
    prevHash = hash
  }
}

const FORGED = 'forged.admin_granted'

/**
 * Does what the owner of the database could do to add an event without a place in the chain: lifts the rules that
 * give every event a number of its own, then copies the event numbered `from` under the action `FORGED`, once for
 * each entry of `as`, with that entry as its number. The copies and the change to the table are undone after
 * `check`.
 */
async function withForgedCopies<T>(
  companyId: string,
  from: number,
  as: readonly (number | null)[],
  check: () => Promise<T>,
): Promise<T> {
  await superDb.execute(sql`alter table app.audit_event drop constraint audit_event_pkey;
    alter table app.audit_event alter column seq drop not null`)
  try {
    for (const seq of as) {
      await superDb.execute(sql`insert into app.audit_event
        select company_id, ${seq}::bigint, occurred_at, actor_id, ${FORGED}, target_id, data, prev_hash, hash
        from app.audit_event where company_id = ${companyId} and seq = ${from}`)
    }
    return await check()
  } finally {
    await superDb.execute(sql`delete from app.audit_event where action = ${FORGED}`)
    await superDb.execute(sql`alter table app.audit_event alter column seq set not null;
      alter table app.audit_event add primary key (company_id, seq)`)
  }
}

test('the first event starts the chain and each later event continues it', async () => {
  const before = Date.now()
  const company = await record(randomUUID(), 3, { targetId: 'invitation-1', data: { role: 'manager' } })
  const events = await storedEvents(company)
  expect(events.map((event) => event.seq)).toEqual([1, 2, 3])
  expect(events.map((event) => event.prevHash)).toEqual([FIRST_PREV_HASH, events[0]?.hash, events[1]?.hash])
  for (const event of events) {
    expect(event).toMatchObject({
      companyId: company,
      actorId: ACTOR,
      action: 'member.invited',
      targetId: 'invitation-1',
      data: { role: 'manager' },
    })
    expect(event.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(event.occurredAt.getTime()).toBeGreaterThanOrEqual(before)
    expect(event.occurredAt.getTime()).toBeLessThanOrEqual(Date.now())
  }
})

test('an event without an actor, a target or data is stored with none', async () => {
  const company = randomUUID()
  await withCompany(db, company, (tx) =>
    audit.recordEvent(tx, { companyId: company, actorId: null, action: 'backup.restored' }),
  )
  expect(await storedEvents(company)).toMatchObject([{ seq: 1, actorId: null, targetId: null, data: {} }])
  expect(await verify(company)).toEqual({ ok: true })
})

test('the hash of an event is an HMAC-SHA256 under a key derived from the master key', async () => {
  const company = await record(randomUUID(), 2, { targetId: 'invitation-1', data: { role: 'manager' } })
  const auditKey = deriveKey(masterKey, 'audit-log')
  for (const event of await storedEvents(company)) {
    const expected = createHmac('sha256', auditKey).update(hashedText(event.prevHash, event)).digest('hex')
    expect(event.hash).toBe(expected)
  }
})

test('a log that nobody touched verifies, whatever its data holds', async () => {
  const company = randomUUID()
  expect(await verify(company)).toEqual({ ok: true })
  const awkward = {
    zebra: 1,
    apple: { nested: [3, 'two', null, true, { b: 1, a: 2 }], empty: {} },
    'clé avec é': 'Zürich, 東京, 🐻',
    aa: 1e21,
    b: 1e-7,
    negativeZero: -0,
    large: Number.MAX_SAFE_INTEGER,
    fraction: 0.1 + 0.2,
    absent: undefined,
    'a"quote': 'line\nbreak',
  }
  await record(company, 2, { data: awkward })
  expect(await verify(company)).toEqual({ ok: true })
})

test('the app cannot update or delete events', async () => {
  await expect(withCompany(db, A, (tx) => tx.delete(auditEvent))).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(withCompany(db, A, (tx) => tx.update(auditEvent).set({ action: 'x' }))).rejects.toMatchObject({
    cause: { code: '42501' },
  })
})

test('an event changed by the owner is detected', async () => {
  expect(await verify(A)).toEqual({ ok: true })
  await superDb.execute(sql`update app.audit_event set action = 'x' where company_id = ${A} and seq = 2`)
  expect(await withCompany(db, A, (tx) => audit.verifyLog(tx))).toEqual({ ok: false, brokenAt: 2 })
})

test('an event rewritten with a plain SHA-256 chain is detected', async () => {
  expect(await verify(B)).toEqual({ ok: true })
  await rewriteWithUnkeyedHashes(superDb, B, 1)
  expect(await withCompany(db, B, (tx) => audit.verifyLog(tx))).toEqual({ ok: false, brokenAt: 1 })
})

test('a later event rewritten with a plain SHA-256 chain is detected where the rewriting starts', async () => {
  const company = await record(randomUUID(), 4)
  await rewriteWithUnkeyedHashes(superDb, company, 3)
  expect(await verify(company)).toEqual({ ok: false, brokenAt: 3 })
})

test('a log does not verify under another master key', async () => {
  const company = await record(randomUUID(), 2)
  const other = createAuditLog(Buffer.alloc(32, 7))
  expect(await withCompany(db, company, (tx) => other.verifyLog(tx))).toEqual({ ok: false, brokenAt: 1 })
})

test('20 concurrent events form one unbroken chain', async () => {
  await Promise.all(Array.from({ length: 20 }, () => withCompany(db, C, (tx) => audit.recordEvent(tx, eventC))))
  expect(await withCompany(db, C, (tx) => audit.verifyLog(tx))).toEqual({ ok: true })
  expect((await storedEvents(C)).map((event) => event.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
})

test('a company sees only its own events', async () => {
  expect(await storedEvents(B)).not.toEqual([])
  const events = await withCompany(db, A, (tx) => tx.select().from(auditEvent))
  expect(events).toHaveLength(3)
  expect(events.every((e) => e.companyId === A)).toBe(true)
})

test('an event for another company than the one of the transaction is refused', async () => {
  const [company, other] = [randomUUID(), await record(randomUUID(), 1)]
  await expect(
    withCompany(db, company, (tx) => audit.recordEvent(tx, { companyId: other, actorId: ACTOR, action: 'x' })),
  ).rejects.toMatchObject({ cause: { code: '42501' } })
  expect(await storedEvents(other)).toHaveLength(1)
})

test('an event that is rolled back leaves no gap', async () => {
  const company = await record(randomUUID(), 1)
  const failing = withCompany(db, company, async (tx) => {
    await audit.recordEvent(tx, { companyId: company, actorId: ACTOR, action: 'member.removed' })
    throw new Error('The request failed')
  })
  await expect(failing).rejects.toThrow('The request failed')
  await record(company, 1)
  expect((await storedEvents(company)).map((event) => event.seq)).toEqual([1, 2])
  expect(await verify(company)).toEqual({ ok: true })
})

test('an event removed from the middle is detected', async () => {
  const company = await record(randomUUID(), 3)
  await superDb.delete(auditEvent).where(and(eq(auditEvent.companyId, company), eq(auditEvent.seq, 2)))
  expect(await verify(company)).toEqual({ ok: false, brokenAt: 2 })
})

test('an event copied into the log of another company is detected', async () => {
  const [from, to] = [await record(randomUUID(), 1), randomUUID()]
  await superDb.execute(sql`insert into app.audit_event
    select ${to}::uuid, seq, occurred_at, actor_id, action, target_id, data, prev_hash, hash
    from app.audit_event where company_id = ${from}`)
  expect(await verify(to)).toEqual({ ok: false, brokenAt: 1 })
  expect(await verify(from)).toEqual({ ok: true })
})

test('an event added before the start of the chain is detected', async () => {
  const company = await record(randomUUID(), 2)
  // The table refuses such a number, and the owner can lift that.
  await superDb.execute(sql`alter table app.audit_event drop constraint audit_event_seq_check`)
  try {
    await superDb.execute(sql`insert into app.audit_event
      select company_id, 0, occurred_at, actor_id, 'forged', target_id, data, prev_hash, hash
      from app.audit_event where company_id = ${company} and seq = 1`)
    expect(await verify(company)).toEqual({ ok: false, brokenAt: 1 })
  } finally {
    await superDb.execute(sql`delete from app.audit_event where seq < 1;
      alter table app.audit_event add constraint audit_event_seq_check check (seq >= 1)`)
  }
})

test('a changed time, actor, target, data or previous hash is detected', async () => {
  const changes = [
    sql`prev_hash = repeat('f', 64)`,
    sql`occurred_at = occurred_at + interval '1 millisecond'`,
    sql`actor_id = null`,
    sql`target_id = 'invitation-2'`,
    sql`data = '{"role": "admin"}'`,
  ]
  for (const change of changes) {
    const company = await record(randomUUID(), 2, { targetId: 'invitation-1', data: { role: 'manager' } })
    await superDb.execute(sql`update app.audit_event set ${change} where company_id = ${company} and seq = 2`)
    expect(await verify(company)).toEqual({ ok: false, brokenAt: 2 })
  }
})

test('a stored value that cannot be hashed is reported as a break, not as an error', async () => {
  const changes = [sql`data = '{"amount": 1e999}'`, sql`occurred_at = 'infinity'`]
  for (const change of changes) {
    const company = await record(randomUUID(), 2)
    await superDb.execute(sql`update app.audit_event set ${change} where company_id = ${company} and seq = 1`)
    expect(await verify(company)).toEqual({ ok: false, brokenAt: 1 })
  }
})

// The limit that the module states: nothing inside the database tells that the end of a log is missing.
test('known limit: removing the most recent events is not detected', async () => {
  const company = await record(randomUUID(), 4)
  await superDb.delete(auditEvent).where(and(eq(auditEvent.companyId, company), gte(auditEvent.seq, 3)))
  expect(await verify(company)).toEqual({ ok: true })
  // Up to all of them: a log emptied by the owner is like the log of a company that has done nothing yet.
  await superDb.delete(auditEvent).where(eq(auditEvent.companyId, company))
  expect(await verify(company)).toEqual({ ok: true })
})

test('an event that could not be read back as it was hashed is refused, and nothing is written', async () => {
  const company = randomUUID()
  const loneSurrogate = '\ud800'
  const refused: Partial<AuditEvent>[] = [
    { data: { amount: Number.NaN } },
    { data: { amount: Number.POSITIVE_INFINITY } },
    { data: { at: new Date() } },
    { data: { amount: 10n } },
    { data: { roles: new Set(['admin']) } },
    { data: { list: [undefined] } },
    { data: { name: loneSurrogate } },
    { data: { [loneSurrogate]: 1 } },
    { data: { name: 'nul\u0000character' } },
    { action: loneSurrogate },
    { targetId: loneSurrogate },
  ]
  for (const event of refused) {
    await expect(record(company, 1, event)).rejects.toThrow(TypeError)
  }
  await expect(record(company, 1, { actorId: 'not-a-uuid' })).rejects.toThrow('The actor id must be a UUID')
  expect(await storedEvents(company)).toEqual([])
})

test('ids written in upper case are recorded as the database returns them', async () => {
  const company = randomUUID()
  await withCompany(db, company.toUpperCase(), (tx) =>
    audit.recordEvent(tx, { companyId: company.toUpperCase(), actorId: ACTOR.toUpperCase(), action: 'member.invited' }),
  )
  await record(company, 1)
  expect(await storedEvents(company)).toMatchObject([
    { seq: 1, companyId: company, actorId: ACTOR },
    { seq: 2, companyId: company, actorId: ACTOR },
  ])
  expect(await verify(company)).toEqual({ ok: true })
})

test('a log longer than what is read at once is verified to its end', async () => {
  // `verifyLog` reads 1000 events at a time.
  const company = await record(randomUUID(), 1203)
  expect(await verify(company)).toEqual({ ok: true })
  await superDb.execute(sql`update app.audit_event set action = 'x' where company_id = ${company} and seq = 1202`)
  expect(await verify(company)).toEqual({ ok: false, brokenAt: 1202 })
})

test('an event without a number is detected, however long the log', async () => {
  // 1000 is what `verifyLog` reads at once: the last two logs do not fit in its first read.
  for (const length of [5, 1000, 1005]) {
    const company = await record(randomUUID(), length)
    const check = await withForgedCopies(company, 1, [null], () => verify(company))
    expect(check).toEqual({ ok: false, brokenAt: length + 1 })
    expect(await verify(company)).toEqual({ ok: true })
  }
})

test('a second event with the number of another is detected, also where one read ends and the next begins', async () => {
  // `verifyLog` reads 1000 events, then starts each later read at the last event of the read before it: the
  // first read ends at event 1000 and the second at event 1999.
  const company = await record(randomUUID(), 2003)
  const copies = [[2], [1000], [1000, 1000, 1000], [1999], [2003]]
  for (const numbers of copies) {
    const [seq] = numbers as [number]
    const check = await withForgedCopies(company, seq, numbers, () => verify(company))
    // Which of two events with one number the database returns first is not defined. The log breaks at the forged
    // one if it comes first, and right after the true one otherwise.
    expect(check).toEqual({ ok: false, brokenAt: expect.toBeOneOf([seq, seq + 1]) })
  }
  expect(await verify(company)).toEqual({ ok: true })
})

test('a transaction without a company is refused, not reported as a log that verifies', async () => {
  // Without a company, row-level security shows no event at all, and a broken log would look like an empty one.
  const company = await record(randomUUID(), 2)
  await superDb.execute(sql`update app.audit_event set action = 'x' where company_id = ${company} and seq = 1`)
  expect(await verify(company)).toEqual({ ok: false, brokenAt: 1 })
  for (const handle of [db, superDb]) {
    await expect(handle.transaction((tx) => audit.verifyLog(tx))).rejects.toThrow(
      'verifyLog needs the transaction of a withCompany call',
    )
  }
  const notACompany = db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.company_id', 'everyone', true)`)
    return audit.verifyLog(tx)
  })
  await expect(notACompany).rejects.toThrow('The company id must be a UUID')
})

test('only the log of the company of the transaction is checked, also by a role that sees every company', async () => {
  const [whole, broken] = [await record(randomUUID(), 3), await record(randomUUID(), 3)]
  await superDb.execute(sql`update app.audit_event set action = 'x' where company_id = ${broken} and seq = 2`)
  // The superuser is not subject to row-level security: it reads the events of every company.
  const asSuperuser = (companyId: string) =>
    superDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`)
      return audit.verifyLog(tx)
    })
  expect(await asSuperuser(whole)).toEqual({ ok: true })
  expect(await asSuperuser(whole.toUpperCase())).toEqual({ ok: true })
  expect(await asSuperuser(broken)).toEqual({ ok: false, brokenAt: 2 })
  // An event without a number in the log of one company says nothing about the log of another.
  expect(await withForgedCopies(broken, 1, [null], () => asSuperuser(whole))).toEqual({ ok: true })
})

test('the shared readers show the stored log of one company, in order', async () => {
  const company = await record(randomUUID(), 2)
  await record(company, 1, { action: 'member.removed' })
  expect(await actionsOf(superDb, company)).toEqual(['member.invited', 'member.invited', 'member.removed'])
  expect(await countEvents(superDb, company, 'member.invited')).toBe(2)
  expect(await countEvents(superDb, company, 'member.left')).toBe(0)
  const rows = await rawRows(superDb, 'app.audit_event')
  expect(rows.filter((row) => row.company_id === company)).toHaveLength(3)
})
