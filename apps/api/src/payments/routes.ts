import type { FastifyInstance } from 'fastify'
import { PAYMENTS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import { paymentBatch } from '../db/accounting-schema.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { noteOf } from '../mileage/texts.ts'
import { answer, closed, day, flag, type IdParams, idParams, listOf, nullable, text } from '../settings/schemas.ts'
import { listBatches } from './list.ts'
import { readyPayments } from './ready.ts'
import { batchFile, cancelBatch, createBatch, markReimbursed } from './service.ts'

const PAYERS = { access: 'payment.prepare', personLimit: PAYMENTS } as const

const whole = { type: 'integer' } as const
const money = { ...whole, description: 'In the smallest unit of `currency`' }
const time = { type: 'string', format: 'date-time' } as const
const person = answer({ userId: text, name: text })
const file = { schema: { type: 'string', format: 'binary' } } as const
const number = answer({ number: whole })

const fileKind = { type: 'string', enum: paymentBatch.fileKind.enumValues } as const

const END = 'The end of the IBAN, or of the account number without one: up to four characters'

const account = answer({
  state: {
    type: 'string',
    enum: ['confirmed', 'pending', 'held', 'none'],
    description:
      'An account that is `pending` waits for someone to confirm it, and an older one is not paid meanwhile. One that is `held` was confirmed before a newer one was refused: it waits for someone to say that it is still right',
  },
  ibanEnd: { ...nullable(text), description: END },
})

const readyReport = answer({
  id: text,
  number: whole,
  title: text,
  amount: { ...money, description: 'Negative for what is owed back' },
  locked: {
    ...flag,
    description: 'A reversal, or a report below zero: it has to be in the batch that pays the person',
  },
  downloadedBatch: {
    ...nullable(
      answer({
        number: whole,
        downloadedAt: time,
        fileKind: { ...fileKind, description: 'What was downloaded, and not what the next batch needs' },
      }),
    ),
    description: 'A cancelled batch that it was in, and whose file had been downloaded',
  },
})

const readyPerson = answer({
  userId: text,
  name: text,
  active: { ...flag, description: 'False for someone who left, and who is paid all the same' },
  total: money,
  account,
  way: {
    ...nullable({ type: 'string', enum: ['file', 'list'] }),
    description:
      'Whether the file for the bank reaches the account, or the person is in the list to type from. Null without an ' +
      'account in use, or when there is nothing to transfer',
  },
  problems: { ...listOf(text), description: 'Why neither the file nor the list can pay this person' },
  reports: listOf(readyReport),
  reversalsNotExported: {
    ...listOf(whole),
    description: 'The numbers of the reversals, and of the reports below zero, that wait for an export',
  },
})

const shownPayment = answer({
  person,
  amount: money,
  byHand: { ...flag, description: 'Paid another way: it is not in the file' },
  way: {
    ...nullable({ type: 'string', enum: ['file', 'list', 'hand'] }),
    description: 'By the file for the bank, from the list to type from, or another way. Null when nothing is paid',
  },
  ibanEnd: { ...nullable(text), description: END },
  accountStopped: {
    ...flag,
    description:
      'Whether the account was held or replaced since the batch was prepared. Always false once the batch is closed',
  },
  reports: listOf(answer({ id: text, number: whole, amount: money })),
})

const shownBatch = answer({
  id: text,
  number: whole,
  state: { type: 'string', enum: paymentBatch.state.enumValues },
  currency: text,
  executeOn: day,
  fileKind: {
    ...fileKind,
    description:
      'The file for the bank, a list to type from that no bank imports, or a ZIP with both: then `way` says who is in ' +
      'which',
  },
  hasApostrophes: {
    ...flag,
    description: 'Whether numbers in the list have an apostrophe in front, for a spreadsheet: it is no part of them',
  },
  hasFile: { ...flag, description: 'False when the batch has no transfer, and once its file was erased' },
  companyAccountStopped: {
    ...flag,
    description: 'The same as `accountStopped`, for the account of the company that the file is paid from',
  },
  total: money,
  payments: listOf(shownPayment),
  createdBy: person,
  createdAt: time,
  downloadedBy: nullable(person),
  firstDownloadedAt: nullable(time),
  closedBy: nullable(person),
  closedAt: nullable(time),
  cancelReason: nullable(text),
})

/** Adds the routes of payments. */
export async function paymentRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { before?: string; limit: number } }>(
    '/api/payments',
    {
      config: PAYERS,
      schema: {
        summary: 'Lists the batches of payments, from the latest',
        querystring: closed({ before: text, limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }),
        response: {
          200: answer({ batches: listOf(shownBatch), next: nullable(text) }),
          400: refusal('INVALID_REQUEST'),
        },
      },
    },
    async (request) => listBatches(deps, memberOf(request), request.query),
  )

  app.get(
    '/api/payments/ready',
    {
      config: PAYERS,
      schema: {
        summary: 'Lists the people who are owed something, with their exported reports and what stands in the way',
        response: {
          200: answer({
            currency: text,
            companyAccount: account,
            hasBankFile: {
              ...flag,
              description: 'Whether the company can give its bank a file. Without it, everybody is in a list',
            },
            problems: { ...listOf(text), description: 'What stands in the way of every payment' },
            people: listOf(readyPerson),
          }),
        },
      },
    },
    async (request) => readyPayments(deps, memberOf(request)),
  )

  app.post<{ Body: { id: string; executeOn: string; reportIds: string[]; byHand: string[] } }>(
    '/api/payments',
    {
      config: PAYERS,
      schema: {
        summary: 'Prepares the payment of at most 1,000 exported reports, with one payment for each of their owners',
        body: closed(
          {
            id: uuid,
            executeOn: { ...day, description: 'When the bank is asked to pay: today, or up to 60 days ahead' },
            reportIds: { type: 'array', minItems: 1, items: uuid },
            byHand: {
              type: 'array',
              items: uuid,
              description: 'The people of the batch who are paid another way, and not by its file',
            },
          },
          ['id', 'executeOn', 'reportIds', 'byHand'],
        ),
        response: {
          200: { ...number, description: 'The same request was made before' },
          201: { ...number, description: 'The batch is prepared' },
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('ID_ALREADY_USED', 'ALREADY_IN_A_BATCH'),
          422: {
            ...answer(
              {
                code: {
                  type: 'string',
                  enum: [
                    'TOO_MANY',
                    'UNKNOWN_REPORT',
                    'NOT_EXPORTED',
                    'UNKNOWN_PERSON',
                    'REVERSAL_LEFT_OUT',
                    'COMPANY_ACCOUNT_MISSING',
                    'COMPANY_ACCOUNT_HELD',
                    'BATCH_REFUSED',
                  ],
                },
              },
              { problems: listOf(answer({ userId: nullable(text), code: text })), numbers: listOf(whole) },
            ),
            description:
              'With `BATCH_REFUSED`, `problems` says who cannot be paid and why, without a person for what concerns ' +
              'the whole batch. With `REVERSAL_LEFT_OUT`, `numbers` lists what is owed back and has to be in it.',
          },
        },
      },
    },
    async (request, reply) => {
      const { created, number } = await createBatch(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send({ number })
    },
  )

  app.get<IdParams>(
    '/api/payments/:id/file',
    {
      config: PAYERS,
      schema: {
        summary: 'Downloads the file of a batch, for the bank or to type from: the same one each time',
        params: idParams,
        response: {
          200: {
            description: 'The file, with its SHA-256 in the header X-Content-SHA256',
            content: { 'application/xml': file, 'text/csv': file, 'application/zip': file },
          },
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: { ...refusal('NOT_FOUND'), description: 'There is no such batch, or it has no transfer' },
          409: {
            ...refusal('BATCH_CLOSED', 'ACCOUNT_STOPPED'),
            description:
              'With `BATCH_CLOSED`, the batch is cancelled. With `ACCOUNT_STOPPED`, an account of the file was held or ' +
              'replaced before its first download: the batch has to be cancelled and prepared again',
          },
        },
      },
    },
    async (request, reply) => {
      const { name, type, content, sha256 } = await batchFile(deps, memberOf(request), request.params.id)
      return reply
        .headers({
          'content-disposition': `attachment; filename="${name}"`,
          'x-content-sha256': sha256,
          'x-content-type-options': 'nosniff',
        })
        .type(type)
        .send(content)
    },
  )

  app.post<IdParams>(
    '/api/payments/:id/reimbursed',
    {
      config: PAYERS,
      schema: {
        summary: 'Marks a batch as paid by the bank, and its reports as reimbursed',
        params: idParams,
        response: {
          200: shownBatch,
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: {
            ...refusal('BATCH_CLOSED', 'ACCOUNT_STOPPED'),
            description:
              'With `ACCOUNT_STOPPED`, the file was never downloaded, and one of its accounts was held or replaced since',
          },
        },
      },
    },
    async (request) => markReimbursed(deps, memberOf(request), request.params.id),
  )

  app.post<IdParams & { Body: { notSent?: boolean; reason?: string } }>(
    '/api/payments/:id/cancel',
    {
      config: PAYERS,
      schema: {
        summary: 'Cancels a batch, so that its reports can be paid again',
        params: idParams,
        body: closed({
          notSent: { ...flag, description: 'That the bank was not given the file, once it was downloaded' },
          reason: { type: 'string', minLength: 1, maxLength: 500 },
        }),
        response: {
          200: shownBatch,
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: {
            ...refusal('BATCH_CLOSED', 'FILE_WAS_DOWNLOADED'),
            description: 'With `FILE_WAS_DOWNLOADED`, `notSent` and `reason` are needed',
          },
        },
      },
    },
    async (request) => {
      const { notSent, reason } = request.body
      return cancelBatch(deps, memberOf(request), request.params.id, {
        ...(notSent === undefined ? {} : { notSent }),
        ...(reason === undefined ? {} : { reason: noteOf(reason) }),
      })
    },
  )
}
