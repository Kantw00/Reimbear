import type { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { memberOf } from '../business/ids.ts'
import { requireFreshProof } from '../business/proof.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { answer, closed, flag, listOf, nullable, text } from '../settings/schemas.ts'
import { eraseDue, eraseLeaver, readRetention } from './erase.ts'
import { exportDataOfLeaver, exportOwnData } from './export.ts'

const HOUR = 3600
const whole = { type: 'integer' } as const
const counted = { type: 'integer', minimum: 0 } as const
const password = { type: 'string', maxLength: 1024 } as const

const leaver = answer({
  ...{ userId: text, name: text, reports: whole, expenses: whole, receipts: whole },
  email: { ...text, description: 'What tells two people of the same name apart' },
  erasable: { ...flag, description: 'Whether something is left that can go at once, settings and notices included' },
})
const others =
  'What is in no report to erase: expenses, receipts, files made for the accounting or the bank, and the bank accounts ' +
  'and vehicles of people that are no longer used'

const archive = {
  description: 'The archive: `data.json`, and the receipts in the folder `receipts`',
  content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } },
} as const

const sendArchive = (reply: FastifyReply, content: Readable) =>
  reply
    .headers({
      'content-disposition': 'attachment; filename="personal-data.zip"',
      'x-content-type-options': 'nosniff',
    })
    .type('application/zip')
    .send(content)

type Confirmation = { password?: string } & ({ reports: number; others: number } | { userId: string })

/** Adds the routes of personal data: what a person can take away, and what is erased. */
export async function privacyRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.post(
    '/api/privacy/export',
    {
      // It reads every receipt of the person.
      config: { access: 'member', rateLimit: { max: 10, windowSeconds: HOUR, counts: 'all' } },
      schema: {
        summary: 'Downloads all that the server knows of the person in this company, as a ZIP with their receipts',
        response: { 200: archive, 429: refusal('RATE_LIMITED') },
      },
    },
    async (request, reply) => {
      const { session } = request
      if (!session) throw new Error('The route has no session')
      return sendArchive(reply, await exportOwnData(deps, memberOf(request), session))
    },
  )

  app.post<{ Params: { userId: string }; Body: { password?: string } }>(
    '/api/privacy/leavers/:userId/export',
    {
      config: { access: 'settings.manage', rateLimit: { max: 30, windowSeconds: HOUR, counts: 'all' } },
      schema: {
        summary: 'Downloads all that the server knows of someone who has left the company, for them, as the same ZIP',
        params: closed({ userId: uuid }, ['userId']),
        body: closed({ password }),
        response: {
          200: archive,
          403: refusal('PROOF_NEEDED', 'INVALID_CREDENTIALS', 'FORBIDDEN'),
          409: refusal('PERSON_STILL_ACTIVE'),
          422: refusal('UNKNOWN_PERSON'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request, reply) => {
      await requireFreshProof(deps, request, request.body.password)
      return sendArchive(reply, await exportDataOfLeaver(deps, memberOf(request), request.params.userId))
    },
  )

  app.get(
    '/api/privacy/retention',
    {
      config: { access: 'settings.manage' },
      schema: {
        summary: 'Counts what is past its legal period, and lists who has left, with what can go at once',
        response: {
          200: answer({
            retentionYears: {
              ...nullable(whole),
              description: 'Null while the company has no period: nothing is past one then',
            },
            reports: { ...whole, description: 'Reports whose receipts and texts can be erased' },
            others: { ...whole, description: others },
            dueSince: {
              ...nullable(text),
              description: 'The day from which the oldest of it could be erased, or null when nothing can be',
            },
            leavers: { ...listOf(leaver), description: 'Everyone who has left, with what each never submitted' },
          }),
        },
      },
    },
    async (request) => readRetention(deps, memberOf(request)),
  )

  app.post<{ Body: Confirmation }>(
    '/api/privacy/erase',
    {
      // One request erases some hundreds of reports, and a company can have tens of thousands.
      config: { access: 'settings.manage', rateLimit: { max: 200, windowSeconds: HOUR, counts: 'all' } },
      schema: {
        summary: 'Erases for good what is past its legal period, or what someone who has left never submitted',
        body: {
          oneOf: [
            closed(
              {
                reports: { ...counted, description: 'The number that the administrator was shown, and confirms' },
                others: { ...counted, description: 'The same' },
                password,
              },
              ['reports', 'others'],
            ),
            closed({ userId: uuid, password }, ['userId']),
          ],
        },
        response: {
          200: answer({
            reports: whole,
            expenses: whole,
            receipts: whole,
            more: { ...flag, description: 'Whether there was too much for one request: ask again' },
          }),
          400: refusal('INVALID_REQUEST'),
          403: refusal('PROOF_NEEDED', 'INVALID_CREDENTIALS', 'FORBIDDEN'),
          409: refusal('CHANGED_MEANWHILE', 'PERSON_STILL_ACTIVE'),
          422: refusal('UNKNOWN_PERSON'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => {
      const { body } = request
      await requireFreshProof(deps, request, body.password)
      return 'userId' in body
        ? eraseLeaver(deps, memberOf(request), body.userId)
        : eraseDue(deps, memberOf(request), body)
    },
  )
}
