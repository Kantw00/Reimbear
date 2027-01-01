import type { AccountType } from '@reimbear/payments'
import type { FastifyInstance } from 'fastify'
import type { Member } from '../auth/guard.ts'
import { SETTINGS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import { requireFreshProof } from '../business/proof.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { nullableUuid, uuid } from '../id-schema.ts'
import {
  accountsOf,
  decideAccount,
  enterAccount,
  parseDetails,
  readPendingAccounts,
  type TypedDetails,
  useAccountAgain,
} from './bank-accounts.ts'
import { changePerson, listApprovers, listPeople, ownSettings, type Substitute, setSubstitute } from './service.ts'
import { changeTeam, createTeam, listTeams, type NewTeam, setTeamMembers, type TeamChange } from './teams.ts'

const text = { type: 'string' }
/** PostgreSQL has no year 0. */
const day = { type: 'string', format: 'date', pattern: '^(?!0000)' }

/** An object that has all of these properties, unless `optional` names them, and no other. */
const object = (properties: Record<string, object>, optional: readonly string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties,
})
const listOf = (items: object) => ({ type: 'array', items })
const orNull = (schema: object) => ({ anyOf: [schema, { type: 'null' }] })

const named = { userId: uuid, name: text }
const owner = { ...named, email: text }
const absence = { userId: uuid, from: day, until: day }
const person = object({
  ...named,
  roles: listOf({ type: 'string', enum: ['employee', 'manager', 'accountant', 'admin'] }),
  teamId: { type: ['string', 'null'] },
  managerId: { type: ['string', 'null'] },
  managerFrom: { type: ['string', 'null'], enum: ['person', 'team', null] },
  managerValid: { type: 'boolean' },
  substitute: orNull(object(absence)),
})
const team = object({
  id: uuid,
  name: text,
  manager: orNull(object(named)),
  managerValid: { type: 'boolean' },
  members: { type: 'integer' },
  newcomers: { type: 'boolean' },
})
const ownPerson = object({
  manager: orNull(object(named)),
  substitute: orNull(object({ ...named, ...absence })),
  readingSeen: { type: 'boolean' },
})

/** As long as the payment files take: a longer town would be cut there, and a longer post code refused. */
const address = object(
  {
    street: { type: 'string', maxLength: 70 },
    buildingNumber: { type: 'string', maxLength: 16 },
    postCode: { type: 'string', maxLength: 16 },
    town: { type: 'string', maxLength: 35 },
    country: { type: 'string', maxLength: 2 },
  },
  ['street', 'buildingNumber'],
)
const numbers = {
  country: { type: 'string', maxLength: 2, description: 'Where the bank is' },
  accountNumber: text,
  bankCode: { ...text, description: 'Such as a routing number, a sort code, a BSB or an IFSC' },
  branchCode: { ...text, description: 'In Canada the transit number and in Japan the branch. Empty elsewhere' },
  bankName: text,
  accountType: {
    type: 'string',
    enum: ['checking', 'savings', 'ordinary', 'current', 'transmission', 'other'] satisfies AccountType[],
    description:
      'What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), ' +
      'South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). ' +
      'A client has to ask for it there',
  },
}
const wholeNumbers = orNull(object(numbers, ['accountType']))
const national = {
  ...wholeNumbers,
  description: 'The numbers of an account without an IBAN, whole. Null when it has one',
}
const end = { ...text, description: 'The end of the IBAN, or of the account number without one: up to four characters' }
const ownNational = {
  ...wholeNumbers,
  description:
    'The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN',
}
const shown = { id: uuid, name: text, ibanEnd: end, national: ownNational, address }
const shownAccount = object(shown)
const ownAccounts = object({
  confirmed: orNull(shownAccount),
  pending: orNull(shownAccount),
  refused: orNull(object({ ...shown, refusedAt: { type: 'string', format: 'date-time' } })),
  held: {
    ...orNull(shownAccount),
    description: 'A confirmed account that is not paid, since a newer one was refused, until someone says it is right',
  },
})
const pendingAccount = object({
  id: uuid,
  person: orNull(object(owner)),
  iban: {
    ...text,
    description: 'The IBAN. Of an account without one, its numbers in one text, which `national` gives apart',
  },
  national,
  name: text,
  address,
  changed: { type: 'boolean' },
  previousEnd: { type: ['string', 'null'] },
  paidEnd: { type: ['string', 'null'] },
  enteredAt: { type: 'string', format: 'date-time' },
})
const heldAccount = object({
  id: uuid,
  person: orNull(object(owner)),
  name: text,
  ibanEnd: end,
  heldAt: { type: 'string', format: 'date-time' },
})

/** Adds the routes of the people of a company, their teams, managers and substitutes, and the bank accounts. */
export async function peopleRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  managerRoutes(app, deps)
  teamRoutes(app, deps)
  // The account of the company is the one that nobody owns.
  accountRoutes(app, deps, { url: '/api/bank-account', access: 'expense.create', isCompany: false })
  accountRoutes(app, deps, { url: '/api/company-account', access: 'payment.prepare', isCompany: true })
  decisionRoutes(app, deps)
}

function managerRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/people',
    {
      config: { access: 'member.manage' },
      schema: {
        summary: 'Lists the members with their teams, managers and substitutes',
        response: { 200: object({ people: listOf(person) }) },
      },
    },
    async (request) => ({ people: await withCompany(deps.db, memberOf(request).companyId, listPeople) }),
  )

  app.get(
    '/api/people/approvers',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Lists who can be a manager or a substitute',
        response: { 200: object({ people: listOf(object(named)) }) },
      },
    },
    async (request) => ({ people: await withCompany(deps.db, memberOf(request).companyId, listApprovers) }),
  )

  app.get(
    '/api/people/me',
    {
      config: { access: 'member' },
      schema: { summary: 'Tells who the manager and the substitute of the caller are', response: { 200: ownPerson } },
    },
    async (request) => {
      const member = memberOf(request)
      return withCompany(deps.db, member.companyId, (tx) => ownSettings(tx, member))
    },
  )

  app.patch<{ Params: { userId: string }; Body: { managerId?: string | null; teamId?: string | null } }>(
    '/api/people/:userId',
    {
      config: { access: 'member.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Gives a member another team or a manager of their own, or takes them away',
        params: object({ userId: uuid }),
        body: {
          ...object({ managerId: nullableUuid, teamId: nullableUuid }, ['managerId', 'teamId']),
          minProperties: 1,
        },
        response: {
          200: person,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          422: refusal('MANAGER_NOT_ALLOWED', 'UNKNOWN_TEAM'),
        },
      },
    },
    async (request) => {
      const { managerId, teamId } = request.body
      return changePerson(deps, memberOf(request), { userId: request.params.userId, managerId, teamId })
    },
  )

  app.put<{ Body: Substitute | null | undefined }>(
    '/api/people/me/substitute',
    {
      config: { access: 'report.approve', personLimit: SETTINGS },
      schema: {
        summary: 'Names who approves for the caller during an absence, or nobody',
        body: orNull(object(absence)),
        response: { 200: ownPerson, 403: refusal('FORBIDDEN'), 422: refusal('SUBSTITUTE_NOT_ALLOWED') },
      },
    },
    async (request) => {
      const { body } = request
      // The schema takes a body that is missing for null, which would remove the substitute.
      if (body === undefined || (body && body.from > body.until)) throw new ApiError(400, 'INVALID_REQUEST')
      return setSubstitute(deps, memberOf(request), body)
    },
  )
}

function teamRoutes(app: FastifyInstance, deps: Deps): void {
  const config = { access: 'member.manage', personLimit: SETTINGS } as const
  const params = object({ id: uuid })
  const flag = { type: 'boolean' }

  app.get(
    '/api/teams',
    {
      config,
      schema: {
        summary: 'Lists the teams that are not archived, with their managers and how many people they have',
        response: { 200: object({ teams: listOf(team) }) },
      },
    },
    async (request) => {
      const { companyId } = memberOf(request)
      return { teams: await withCompany(deps.db, companyId, (tx) => listTeams(tx, companyId)) }
    },
  )

  app.post<{ Body: NewTeam }>(
    '/api/teams',
    {
      config,
      schema: {
        summary: 'Makes a team, whose manager approves for the people in it',
        body: object({ id: uuid, name: text, managerId: nullableUuid, newcomers: flag }, ['managerId', 'newcomers']),
        response: {
          200: team,
          201: team,
          403: refusal('FORBIDDEN'),
          409: refusal('LIMIT_REACHED', 'ID_ALREADY_USED', 'NAME_TAKEN'),
          422: refusal('MANAGER_NOT_ALLOWED'),
        },
      },
    },
    async (request, reply) => {
      const made = await createTeam(deps, memberOf(request), request.body)
      return reply.code(made.isNew ? 201 : 200).send(made.team)
    },
  )

  app.patch<{ Params: { id: string }; Body: TeamChange }>(
    '/api/teams/:id',
    {
      config,
      schema: {
        summary: 'Renames a team, gives it another manager, makes it the one for newcomers, or archives it',
        params,
        body: {
          ...object({ name: text, managerId: nullableUuid, newcomers: flag, archived: flag }, [
            'name',
            'managerId',
            'newcomers',
            'archived',
          ]),
          minProperties: 1,
        },
        response: {
          200: team,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('NAME_TAKEN', 'TEAM_NOT_EMPTY'),
          422: refusal('MANAGER_NOT_ALLOWED'),
        },
      },
    },
    async (request) => changeTeam(deps, memberOf(request), request.params.id, request.body),
  )

  const people = { ...listOf(uuid), maxItems: 500 }
  app.put<{ Params: { id: string }; Body: { add: string[]; remove: string[] } }>(
    '/api/teams/:id/members',
    {
      config,
      schema: {
        summary: 'Moves people into a team, from whichever they are in, and takes others out of it',
        params,
        body: object({ add: people, remove: people }),
        response: {
          200: team,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          422: refusal('UNKNOWN_PERSON'),
        },
      },
    },
    async (request) => setTeamMembers(deps, memberOf(request), request.params.id, request.body),
  )
}

type AccountBody = TypedDetails & { password?: string }

function accountRoutes(
  app: FastifyInstance,
  deps: Deps,
  { url, access, isCompany }: { url: string; access: 'expense.create' | 'payment.prepare'; isCompany: boolean },
): void {
  const whose = isCompany ? 'the company' : 'the caller'

  app.get(
    url,
    {
      config: { access },
      schema: { summary: `Shows the bank accounts of ${whose}`, response: { 200: ownAccounts } },
    },
    async (request) => {
      const member = memberOf(request)
      return withCompany(deps.db, member.companyId, (tx) =>
        accountsOf(tx, deps, member, isCompany ? null : member.userId),
      )
    },
  )

  app.put<{ Body: AccountBody }>(
    url,
    {
      config: { access, rateLimit: { max: 10, windowSeconds: 3600, counts: 'all' } },
      schema: {
        summary: `Enters a bank account of ${whose}, which waits until someone else confirms it`,
        description:
          'The account has either `iban` or `national`. Nothing but an IBAN has check digits that can be tested ' +
          'everywhere, so whoever types other numbers is asked for the account number twice.',
        body: object(
          {
            iban: text,
            national: object(numbers, ['bankCode', 'branchCode', 'accountType']),
            ...{ name: text, address, password: text },
          },
          ['iban', 'national', 'password'],
        ),
        response: {
          200: ownAccounts,
          403: refusal('PROOF_NEEDED', 'INVALID_CREDENTIALS', 'FORBIDDEN'),
          422: refusal(
            ...['IBAN_INVALID', 'QR_IBAN', 'IBAN_NEEDED', 'BANK_CODE_INVALID', 'BRANCH_CODE_INVALID'],
            ...['ACCOUNT_NUMBER_INVALID', 'ACCOUNT_TYPE_INVALID', 'BANK_NAME_INVALID'],
          ),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const { password, ...typed } = request.body
      const details = parseDetails(typed)
      await requireFreshProof(deps, request, password)
      return enterAccount(deps, member, isCompany ? null : member.userId, details)
    },
  )
}

function decisionRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/bank-accounts/pending',
    {
      // Who may decide depends on each account: see `readPendingAccounts`.
      config: { access: 'member' },
      schema: {
        summary:
          'Lists the bank accounts that the caller can confirm, with their whole number, or say to be still right',
        response: {
          200: object({ accounts: listOf(pendingAccount), held: listOf(heldAccount) }),
          403: refusal('FORBIDDEN'),
        },
      },
    },
    async (request) => readPendingAccounts(deps, memberOf(request)),
  )

  // Who may decide depends on the account: see `decideAccount`. One accountant may confirm the accounts of a whole
  // company on its first day. Wrong passwords have a limit of their own.
  const config = { access: 'member', rateLimit: { max: 300, windowSeconds: 3600, counts: 'all' } } as const
  const params = object({ id: uuid })
  const conflicts = ['OWN_BANK_ACCOUNT', 'ALREADY_DECIDED']
  const refusals = {
    404: refusal('NOT_FOUND'),
    409: refusal(...conflicts),
    429: refusal('RATE_LIMITED'),
  }

  // Both send money somewhere, which a session that someone took over does not do.
  const withProof = [
    {
      path: 'confirm',
      conflicts,
      summary: 'Confirms a bank account that waits, which is paid from then on',
      decide: (member: Member, id: string) => decideAccount(deps, member, id, 'confirmed'),
    },
    {
      path: 'use-again',
      conflicts: [...conflicts, 'NEWER_ACCOUNT_WAITS'],
      summary: 'Says that a bank account that is held is still right, which is paid again from then on',
      decide: (member: Member, id: string) => useAccountAgain(deps, member, id),
    },
  ]
  for (const { path, conflicts, summary, decide } of withProof) {
    app.post<{ Params: { id: string }; Body: { password?: string } }>(
      `/api/bank-accounts/:id/${path}`,
      {
        config,
        schema: {
          summary,
          params,
          body: object({ password: text }, ['password']),
          response: {
            204: { type: 'null' },
            403: refusal('PROOF_NEEDED', 'INVALID_CREDENTIALS', 'FORBIDDEN'),
            ...refusals,
            409: refusal(...conflicts),
          },
        },
      },
      async (request, reply) => {
        await requireFreshProof(deps, request, request.body.password)
        await decide(memberOf(request), request.params.id)
        return reply.code(204).send()
      },
    )
  }

  app.post<{ Params: { id: string } }>(
    '/api/bank-accounts/:id/refuse',
    {
      config,
      schema: {
        summary: 'Refuses a bank account that waits, and holds the one that was confirmed before',
        params,
        response: { 204: { type: 'null' }, 403: refusal('FORBIDDEN'), ...refusals },
      },
    },
    async (request, reply) => {
      await decideAccount(deps, memberOf(request), request.params.id, 'refused')
      return reply.code(204).send()
    },
  )
}
