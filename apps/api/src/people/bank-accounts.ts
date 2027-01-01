import { randomUUID } from 'node:crypto'
import { type Colleague, can, isAnyCountry } from '@reimbear/core'
import {
  type AccountNumbers,
  accountEnd,
  isIban,
  isQrIban,
  type NationalAccount,
  type NationalProblem,
  type Party,
  readNational,
} from '@reimbear/payments'
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { parseName } from '../auth/names.ts'
import { type Rule, stillAllowed } from '../auth/still-allowed.ts'
import { notFound } from '../business/ids.ts'
import { companyKey, decryptSecret, encryptSecret } from '../crypto/secrets.ts'
import { type BankAccountRow, bankAccount } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { memberView, notice } from '../db/expense-schema.ts'
import { colleaguesOf } from '../db/people.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import type { Named } from './service.ts'

export type Address = Party['address']

/** What is kept encrypted, under the key of the company. An IBAN is in its electronic form. */
export type AccountDetails = { name: string; address: Address } & AccountNumbers

/** An account as someone types it: with an IBAN, or with the numbers of its country. */
export type TypedDetails = {
  name: string
  address: Address
  iban?: string
  national?: Omit<NationalAccount, 'bankCode' | 'branchCode'> & { bankCode?: string; branchCode?: string }
}

/**
 * An account as it is shown again. Of an IBAN that is its end alone, because its check digits were tested. Whoever
 * typed other numbers sees them whole: nobody but them can tell that a digit is wrong.
 */
export type ShownAccount = {
  id: string
  name: string
  ibanEnd: string
  /** Null for an account with an IBAN, and for whoever did not enter it. */
  national: NationalAccount | null
  address: Address
}

export type OwnAccounts = {
  confirmed: ShownAccount | null
  pending: ShownAccount | null
  /** The last one entered, when it was refused. The confirmed one is still paid. */
  refused: (ShownAccount & { refusedAt: string }) | null
  /** The one that was confirmed and is not paid any more, since a newer one was refused. */
  held: ShownAccount | null
}

/** The address stands beside the name, which anyone can change and two people can share. */
export type Owner = Named & { email: string }

export type PendingAccount = {
  id: string
  name: string
  address: Address
  /** What has to be compared. Without an IBAN, the numbers in one text, for a client that does not know `national`. */
  iban: string
  national: NationalAccount | null
  /** Null for the account of the company. */
  person: Owner | null
  /** Whether it replaces another one. */
  changed: boolean
  /** The end of the account before, which can be one that was refused. */
  previousEnd: string | null
  /** The end of the confirmed account, which is held if this one is refused. Null when there is none. */
  paidEnd: string | null
  enteredAt: string
}

/** A confirmed account that is not paid until someone says that it is still right. */
export type HeldAccount = {
  id: string
  /** Null for the account of the company. */
  person: Owner | null
  /** Of whom it is at the bank. */
  name: string
  ibanEnd: string
  heldAt: string
}

const invalidRequest = () => new ApiError(400, 'INVALID_REQUEST')

const NATIONAL_REFUSALS: Readonly<Record<NationalProblem, string>> = {
  country: 'IBAN_NEEDED',
  'bank-code': 'BANK_CODE_INVALID',
  'branch-code': 'BRANCH_CODE_INVALID',
  'account-number': 'ACCOUNT_NUMBER_INVALID',
  'account-type': 'ACCOUNT_TYPE_INVALID',
  'bank-name': 'BANK_NAME_INVALID',
}

/** Reads the details that someone typed. The IBAN can have the spaces of its printed form. */
export function parseDetails(input: TypedDetails): AccountDetails {
  const numbers = parseNumbers(input)
  const { street, buildingNumber, postCode, town, country } = input.address
  if (!isAnyCountry(country)) throw invalidRequest()
  return {
    name: oneLine(input.name),
    ...numbers,
    address: {
      ...(street === undefined ? {} : { street: oneLine(street) }),
      ...(buildingNumber === undefined ? {} : { buildingNumber: oneLine(buildingNumber) }),
      // Some countries have none.
      postCode: postCode === '' ? '' : oneLine(postCode),
      town: oneLine(town),
      country,
    },
  }
}

function parseNumbers({ iban: typed, national }: TypedDetails): AccountNumbers {
  // One of the two, or nobody could say which one is paid.
  if ((typed === undefined) === (national === undefined)) throw invalidRequest()
  if (national === undefined) {
    const iban = (typed ?? '').replaceAll(' ', '')
    if (!isIban(iban)) throw new ApiError(422, 'IBAN_INVALID')
    if (isQrIban(iban)) throw new ApiError(422, 'QR_IBAN')
    return { iban }
  }
  if (!isAnyCountry(national.country)) throw invalidRequest()
  const read = readNational({ bankCode: '', branchCode: '', ...national })
  if ('problem' in read) throw new ApiError(422, NATIONAL_REFUSALS[read.problem])
  return { national: { ...read.account, bankName: oneLine(read.account.bankName) } }
}

/** The numbers of an account in one text. */
function inOneText({ iban, national }: AccountNumbers): string {
  if (national === undefined) return iban
  return [national.bankCode, national.branchCode, national.accountNumber].filter((part) => part !== '').join(' / ')
}

function oneLine(text: string): string {
  const parsed = parseName(text)
  if (parsed === null) throw invalidRequest()
  return parsed
}

/**
 * Enters an account, which replaces one that waits. `ownerId` is null for the account of the company. It is paid once
 * someone else has confirmed it. The person who typed it is told as well: it could be someone else, in their session.
 */
export async function enterAccount(
  deps: Deps,
  member: Member,
  ownerId: string | null,
  details: AccountDetails,
): Promise<OwnAccounts> {
  const { companyId, userId: actorId } = member
  const accounts = await withCompany(deps.db, companyId, async (tx) => {
    await lockEntries(tx, companyId, ownerId)
    const ofOwner = accountsOfOwner(companyId, ownerId)
    // This waits for a decision that is being made on the account that it replaces.
    await tx
      .update(bankAccount)
      .set({ state: 'replaced' })
      .where(and(ofOwner, eq(bankAccount.state, 'pending')))
    const needed = ownerId === null ? 'payment.prepare' : 'expense.create'
    // What was replaced is undone with the rest.
    await stillAllowed(tx, member, needed)
    const [paid] = await tx
      .select({ id: bankAccount.id })
      .from(bankAccount)
      .where(and(ofOwner, eq(bankAccount.state, 'confirmed')))

    const id = randomUUID()
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    await tx.insert(bankAccount).values({
      id,
      companyId,
      ownerId,
      detailsEncrypted: encryptSecret(key, JSON.stringify(details), contextOf(id)),
      ibanEnd: accountEnd(details),
      enteredBy: actorId,
    })

    const people = await colleaguesOf(tx)
    const owner = ownerId ?? actorId
    const about = { companyId, actorId, data: dataOf({ id, ownerId }) }
    await notify(tx, deps, { ...about, kind: 'bank-account-entered', to: [owner], includeActor: true })
    const deciders = decidersOf(people, { ownerId, enteredBy: actorId })
    await notify(tx, deps, { ...about, kind: 'bank-account-to-confirm', to: deciders })
    if (paid) {
      // It would take the place of an account that is paid: someone could be sending the money elsewhere.
      const administrators = people.filter(({ active, roles }) => active && can(roles, 'settings.manage'))
      const to = administrators.map(({ userId }) => userId).filter((userId) => userId !== owner)
      const data = { ...about.data, replaces: 'true' }
      await notify(tx, deps, { ...about, kind: 'bank-account-entered', to, data })
    }
    const answer = await accountsOf(tx, deps, member, ownerId)
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'bank-account.entered', targetId: id })
    await stillAllowed(tx, member, needed)
    return answer
  })
  deps.outbox.dispatchSoon()
  return accounts
}

/**
 * Makes the other entries of this owner wait until the transaction ends. Two first accounts have no row to wait for.
 */
async function lockEntries(tx: Tx, companyId: string, ownerId: string | null): Promise<void> {
  const lock = `reimbear.bank-account:${companyId}:${ownerId ?? 'company'}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`)
}

/**
 * The account that is paid, the one that waits or was refused after it, and the one that is held, of a person or of the
 * company, for whom `ownerId` is null. The other accountants read that one whole where they confirm it, which is an event.
 */
export async function accountsOf(
  tx: Tx,
  deps: Deps,
  { companyId, userId: readerId }: Pick<Member, 'companyId' | 'userId'>,
  ownerId: string | null,
): Promise<OwnAccounts> {
  const rows = await rowsOf(tx, companyId, ownerId, [...CURRENT, 'refused'])
  const [last] = rows
  if (!last) return { confirmed: null, pending: null, refused: null, held: null }
  const key = await companyKey(tx, deps.config.secretKey, companyId)
  const shown = (row: BankAccountRow): ShownAccount => {
    const { name, address, national = null } = detailsOf(key, row)
    return { id: row.id, name, ibanEnd: row.ibanEnd, national: row.enteredBy === readerId ? national : null, address }
  }
  const confirmed = rows.find(({ state }) => state === 'confirmed')
  const isHeld = confirmed !== undefined && confirmed.heldAt !== null
  const { state, decidedAt } = last
  // One that was refused long ago may have been erased since: nothing is left of it to show.
  const isErased = last.detailsEncrypted.length === 0
  return {
    confirmed: confirmed && !isHeld ? shown(confirmed) : null,
    pending: state === 'pending' ? shown(last) : null,
    refused:
      state === 'refused' && decidedAt && !isErased ? { ...shown(last), refusedAt: decidedAt.toISOString() } : null,
    held: isHeld ? shown(confirmed) : null,
  }
}

/**
 * The account to pay a person, or the one that the company pays from, for which `ownerId` is null. There is none while
 * a newer one waits to be confirmed, nor once it was refused, until someone says that the older one is right: it may be
 * closed, or no longer theirs.
 */
export async function confirmedAccount(
  tx: Tx,
  deps: Deps,
  companyId: string,
  ownerId: string | null,
): Promise<({ id: string } & AccountDetails) | null> {
  const [row, other] = await currentRows(tx, companyId, ownerId)
  if (!row || other || row.state !== 'confirmed' || row.heldAt !== null) return null
  const key = await companyKey(tx, deps.config.secretKey, companyId)
  return { id: row.id, ...detailsOf(key, row) }
}

/**
 * The accounts that the member can decide on, from the oldest: those that wait, with their whole number, and those that
 * are held while no newer one waits. Each time that they are read is an event.
 */
export async function readPendingAccounts(
  deps: Deps,
  member: Member,
): Promise<{ accounts: PendingAccount[]; held: HeldAccount[] }> {
  const { companyId, userId: actorId } = member
  return withCompany(deps.db, companyId, async (tx) => {
    await stillAllowed(tx, member, mayDecide)
    const people = await colleaguesOf(tx)
    const waiting = await tx
      .select({ account: bankAccount, personName: memberView.name, personEmail: memberView.email })
      .from(bankAccount)
      .leftJoin(memberView, eq(memberView.userId, bankAccount.ownerId))
      .where(
        and(
          eq(bankAccount.companyId, companyId),
          or(eq(bankAccount.state, 'pending'), isNotNull(bankAccount.heldAt)),
          inArray(bankAccount.state, CURRENT),
        ),
      )
      .orderBy(asc(bankAccount.createdAt), asc(bankAccount.id))
    const mine = waiting.filter(({ account }) => decidersOf(people, account).includes(actorId))
    const rows = mine.filter(({ account }) => account.state === 'pending')
    const withNewer = new Set(
      waiting.filter((row) => row.account.state === 'pending').map((row) => row.account.ownerId),
    )
    const previous = await previousAccounts(tx, companyId)
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const personOf = ({ account: { ownerId }, personName, personEmail }: (typeof waiting)[number]) =>
      ownerId === null ? null : { userId: ownerId, name: personName ?? '', email: personEmail ?? '' }
    const accounts = rows.map((row) => {
      const { account } = row
      const { id, ownerId, createdAt } = account
      const before = previous.get(ownerId)
      const details = detailsOf(key, account)
      const { name, address, national = null } = details
      return {
        id,
        person: personOf(row),
        ...{ name, address, iban: inOneText(details), national },
        changed: before !== undefined,
        previousEnd: before?.ibanEnd ?? null,
        paidEnd: before?.state === 'confirmed' ? before.ibanEnd : null,
        enteredAt: createdAt.toISOString(),
      }
    })
    const held = mine.flatMap((row) => {
      const { account } = row
      const { id, ownerId, ibanEnd, heldAt } = account
      if (heldAt === null || withNewer.has(ownerId)) return []
      const { name } = detailsOf(key, account)
      return [{ id, person: personOf(row), name, ibanEnd, heldAt: heldAt.toISOString() }]
    })
    const accountIds = accounts.map(({ id }) => id)
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'bank-accounts.read', data: { accountIds } })
    await stillAllowed(tx, member, mayDecide)
    return { accounts, held }
  })
}

type PreviousAccount = Pick<BankAccountRow, 'ownerId' | 'ibanEnd' | 'state'>

/** The account that is confirmed, or else the last one entered, by owner. One that was erased since says nothing. */
async function previousAccounts(tx: Tx, companyId: string): Promise<Map<string | null, PreviousAccount>> {
  const rows = await tx
    .selectDistinctOn([bankAccount.ownerId], {
      ownerId: bankAccount.ownerId,
      ibanEnd: bankAccount.ibanEnd,
      state: bankAccount.state,
    })
    .from(bankAccount)
    .where(
      and(eq(bankAccount.companyId, companyId), ne(bankAccount.state, 'pending'), ne(bankAccount.detailsEncrypted, '')),
    )
    .orderBy(bankAccount.ownerId, desc(eq(bankAccount.state, 'confirmed')), desc(bankAccount.createdAt))
  return new Map(rows.map((row) => [row.ownerId, row]))
}

/**
 * Confirms or refuses an account that waits, once. Confirming replaces the older one. Refusing holds it: its owner may
 * have left it, and it is not paid until someone says that it is right.
 */
export async function decideAccount(
  deps: Deps,
  member: Member,
  id: string,
  decision: 'confirmed' | 'refused',
): Promise<void> {
  const { companyId, userId: actorId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    const account = await lockToDecide(tx, member, id)
    if (account.state !== 'pending') throw new ApiError(409, 'ALREADY_DECIDED')

    const older = and(accountsOfOwner(companyId, account.ownerId), eq(bankAccount.state, 'confirmed'))
    await tx
      .update(bankAccount)
      .set(decision === 'confirmed' ? { state: 'replaced' } : { heldAt: sql`coalesce(${bankAccount.heldAt}, now())` })
      .where(older)
    await tx
      .update(bankAccount)
      .set({ state: decision, decidedBy: actorId, decidedAt: sql`now()` })
      .where(accountWith(companyId, id))
    await tellDecided(tx, deps, account, decision, actorId)
    await deps.audit.recordEvent(tx, { companyId, actorId, action: `bank-account.${decision}`, targetId: id })
    // The event can have waited for a change of the roles.
    await requireDecider(tx, member, account)
  })
  deps.outbox.dispatchSoon()
}

/** Tells the owner what was decided. The account of the company has none: whoever entered it is told to do it again. */
async function tellDecided(
  tx: Tx,
  deps: Deps,
  account: BankAccountRow,
  decision: 'confirmed' | 'refused',
  actorId: string,
): Promise<void> {
  const { companyId, ownerId, enteredBy } = account
  const about = { companyId, actorId, data: dataOf(account) }
  if (decision === 'refused') {
    await notify(tx, deps, { ...about, kind: 'bank-account-refused', to: [ownerId ?? enteredBy] })
  } else if (ownerId !== null) {
    await notify(tx, deps, { ...about, kind: 'bank-account-changed', to: [ownerId] })
  }
}

/**
 * Tells those who can decide on an account that waits, when nobody who was told of it can any more: they left, they
 * lost the role, or there was nobody when it was entered. Whoever was told already is not told again, so it can run at
 * any time, and does after each change of the members and every hour.
 */
export async function tellNewDeciders(tx: Tx, deps: Deps, companyId: string): Promise<void> {
  // The lock keeps two runs from telling the same people.
  const waiting = await tx
    .select()
    .from(bankAccount)
    .where(and(eq(bankAccount.companyId, companyId), eq(bankAccount.state, 'pending')))
    .orderBy(asc(bankAccount.id))
    .for('no key update')
  if (waiting.length === 0) return
  const people = await colleaguesOf(tx)
  const kind = 'bank-account-to-confirm'
  const accountId = sql<string>`${notice.data} ->> 'accountId'`
  const told = await tx
    .select({ userId: notice.userId, accountId })
    .from(notice)
    .where(
      and(
        eq(notice.companyId, companyId),
        eq(notice.kind, kind),
        inArray(
          accountId,
          waiting.map(({ id }) => id),
        ),
      ),
    )
  for (const account of waiting) {
    const knowing = new Set(told.filter((each) => each.accountId === account.id).map(({ userId }) => userId))
    const deciders = decidersOf(people, account)
    if (deciders.some((userId) => knowing.has(userId))) continue
    await notify(tx, deps, { companyId, actorId: account.enteredBy, kind, to: deciders, data: dataOf(account) })
  }
}

/** What a notice holds of an account. That of the company is nobody's own. */
function dataOf({ id, ownerId }: Pick<BankAccountRow, 'id' | 'ownerId'>): Record<string, string> {
  return { accountId: id, ...(ownerId === null && { company: 'true' }) }
}

/**
 * Lets an account that is held be paid again, once someone who could confirm it says that it is right. While a newer
 * one waits, that one is decided on first: nobody would be paid to this one, and its owner would be told that they are.
 */
export async function useAccountAgain(deps: Deps, member: Member, id: string): Promise<void> {
  const { companyId, userId: actorId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    // Whose account it is never changes, so it can be read before anything is locked. An entry takes its locks in this
    // order.
    const [found] = await tx
      .select({ ownerId: bankAccount.ownerId })
      .from(bankAccount)
      .where(accountWith(companyId, id))
    if (found) await lockEntries(tx, companyId, found.ownerId)
    const account = await lockToDecide(tx, member, id)
    if (account.state !== 'confirmed' || account.heldAt === null) throw new ApiError(409, 'ALREADY_DECIDED')
    const current = await currentRows(tx, companyId, account.ownerId)
    if (current.some(({ state }) => state === 'pending')) throw new ApiError(409, 'NEWER_ACCOUNT_WAITS')
    await tx.update(bankAccount).set({ heldAt: null }).where(accountWith(companyId, id))

    if (account.ownerId !== null) {
      const data = { accountId: id, again: 'true' }
      await notify(tx, deps, { companyId, actorId, kind: 'bank-account-changed', to: [account.ownerId], data })
    }
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'bank-account.used-again', targetId: id })
    const change = { before: { held: true }, after: { held: false } }
    await recordSettingChange(tx, deps, { companyId, actorId, area: 'bank-account', targetId: id, ...change })
    // Once nothing is left to wait for, the log included.
    await requireDecider(tx, member, account)
  })
  deps.outbox.dispatchSoon()
}

/**
 * Makes the other decisions on an account wait, and returns it as it is now. Nobody decides on their own account or on
 * one that they entered, the one of the company included.
 */
async function lockToDecide(tx: Tx, member: Member, id: string): Promise<BankAccountRow> {
  const { companyId, userId } = member
  const [account] = await tx.select().from(bankAccount).where(accountWith(companyId, id)).for('no key update')
  // Read once the account is locked: a role can have been taken away meanwhile.
  await stillAllowed(tx, member, mayDecide)
  if (!account) throw notFound()
  if (account.ownerId === userId || account.enteredBy === userId) throw new ApiError(409, 'OWN_BANK_ACCOUNT')
  await requireDecider(tx, member, account)
  return account
}

async function requireDecider(tx: Tx, member: Member, account: BankAccountRow): Promise<void> {
  await stillAllowed(tx, member, mayDecide)
  if (!decidersOf(await colleaguesOf(tx), account).includes(member.userId)) throw new ApiError(403, 'FORBIDDEN')
}

/** What someone needs to decide on any account at all. Which ones they can decide on is another question. */
const mayDecide: Rule = (may) => may('payment.prepare') || may('settings.manage')

/**
 * Who can decide on an account: the accountants who neither own nor entered it, or when there is none, such
 * administrators. Nobody, when the company has nobody else: the account then waits.
 */
function decidersOf(people: readonly Colleague[], account: Pick<BankAccountRow, 'ownerId' | 'enteredBy'>): string[] {
  const others = people.filter(
    ({ active, userId }) => active && userId !== account.ownerId && userId !== account.enteredBy,
  )
  const accountants = others.filter(({ roles }) => can(roles, 'payment.prepare'))
  const deciders = accountants.length > 0 ? accountants : others.filter(({ roles }) => can(roles, 'settings.manage'))
  return deciders.map(({ userId }) => userId)
}

/** The accounts in these states, from the last one entered. At most one is confirmed, and at most one is pending. */
function rowsOf(
  tx: Tx,
  companyId: string,
  ownerId: string | null,
  states: BankAccountRow['state'][],
): Promise<BankAccountRow[]> {
  return tx
    .select()
    .from(bankAccount)
    .where(and(accountsOfOwner(companyId, ownerId), inArray(bankAccount.state, states)))
    .orderBy(desc(bankAccount.createdAt))
}

/** The states of the accounts that nothing has taken the place of yet. */
const CURRENT: BankAccountRow['state'][] = ['confirmed', 'pending']

/** The accounts that nothing has taken the place of yet. */
const currentRows = (tx: Tx, companyId: string, ownerId: string | null) => rowsOf(tx, companyId, ownerId, CURRENT)

/** Whether an account that was confirmed is not paid any more, or not for now. */
export const isStopped = ({ state, heldAt }: Pick<BankAccountRow, 'state' | 'heldAt'>): boolean =>
  state !== 'confirmed' || heldAt !== null

const accountWith = (companyId: string, id: string) => and(eq(bankAccount.companyId, companyId), eq(bankAccount.id, id))

function accountsOfOwner(companyId: string, ownerId: string | null) {
  const ofOwner = ownerId === null ? isNull(bankAccount.ownerId) : eq(bankAccount.ownerId, ownerId)
  return and(eq(bankAccount.companyId, companyId), ofOwner)
}

const contextOf = (id: string) => `bank_account:${id}`

/** Of an account that was erased after the legal period, no details are left to read. */
export function detailsOf(key: Buffer, row: BankAccountRow): AccountDetails {
  return JSON.parse(decryptSecret(key, row.detailsEncrypted, contextOf(row.id))) as AccountDetails
}
