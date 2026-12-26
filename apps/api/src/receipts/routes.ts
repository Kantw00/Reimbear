import type { Readable } from 'node:stream'
import { desc, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { memberOf, notFound } from '../business/ids.ts'
import { companyKey } from '../crypto/secrets.ts'
import { reading } from '../db/accounting-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { MAX_PAGES } from '../preview/protocol.ts'
import { openStored, receiptPages, visibleReceipt } from './access.ts'
import { deleteReceipt } from './delete.ts'
import { EXTENSIONS, fileNameOf } from './file-name.ts'
import { prepareReceipt } from './prepare.ts'
import { MAX_OPEN_UPLOADS, OPEN_UPLOADS_WAIT, openUploads, receiveReceipt, uploadOf } from './upload.ts'

/**
 * What a browser may send as the type of a file. It decides nothing: the first bytes do. The two of the iPhone are
 * here so that such a photo gets the answer that says what to do.
 */
const SENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/octet-stream',
  'image/heic',
  'image/heif',
]

/** A browser that opens an answer by itself runs nothing in it, and no other site can show it. */
const INERT = {
  'content-security-policy': "sandbox; default-src 'none'",
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
}

const idParams = { type: 'object', required: ['id'], properties: { id: uuid } }
const nullable = (type: string) => ({ type: [type, 'null'] })
const file = (type: string, description: string) => ({
  description,
  content: { [type]: { schema: { type: 'string', format: 'binary' } } },
})

const receiptAnswer = {
  description: 'The receipt, without its files',
  type: 'object',
  required: ['id', 'name', 'size', 'sha256', 'receivedAt', 'preview', 'reading'],
  properties: {
    id: uuid,
    name: { type: 'string' },
    size: { type: 'integer' },
    sha256: { type: 'string', description: 'In hexadecimal, of the file as it was sent' },
    receivedAt: { type: 'string', format: 'date-time' },
    preview: {
      type: 'object',
      required: ['state', 'error', 'pages', 'pageCount'],
      properties: {
        state: { type: 'string', enum: ['pending', 'ready', 'failed'] },
        error: nullable('string'),
        pages: {
          type: 'array',
          items: {
            type: 'object',
            required: ['width', 'height'],
            properties: { width: { type: 'integer' }, height: { type: 'integer' } },
          },
        },
        pageCount: { ...nullable('integer'), description: `Pages after the first ${MAX_PAGES} are counted, not shown` },
      },
    },
    reading: {
      type: ['object', 'null'],
      required: ['state', 'reason', 'fields'],
      properties: {
        state: { type: 'string', enum: ['waiting', 'running', 'done', 'failed'] },
        reason: nullable('string'),
        fields: { type: ['object', 'null'], additionalProperties: true },
      },
    },
  },
}

const sentAnswer = (description: string) => ({
  description,
  type: 'object',
  required: ['id', 'sameFileAs'],
  properties: {
    id: uuid,
    sameFileAs: { ...nullable('string'), description: 'Another receipt of the caller that is the same file' },
  },
})

/** Adds the routes of receipts, and names what prepares them for being seen. */
export async function receiptRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  deps.outbox.handleJob('receipt.prepare', (job, attempt) => prepareReceipt(deps, job, attempt))

  app.addHook('onRequest', async (_request, reply) => {
    reply.headers(INERT)
  })

  // The parsers of files are for this route alone, and it takes nothing else.
  await app.register(async (scope) => uploadRoute(scope, deps))

  app.get<{ Params: { id: string } }>(
    '/api/receipts/:id',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Reads a receipt',
        params: idParams,
        response: { 200: receiptAnswer, 404: refusal('NOT_FOUND') },
      },
    },
    async (request) => {
      const member = memberOf(request)
      return await withCompany(deps.db, member.companyId, async (tx) => {
        const row = await visibleReceipt(tx, deps, member, request.params.id)
        const pages = await receiptPages(tx, row.id)
        const [last] = await tx
          .select({ state: reading.state, reason: reading.reason, fields: reading.fields })
          .from(reading)
          .where(eq(reading.receiptId, row.id))
          .orderBy(desc(reading.createdAt), desc(reading.id))
          .limit(1)
        return {
          id: row.id,
          // One that was stored under the name that it came with is named like the others.
          name: fileNameOf(row.originalName, row.mediaType),
          size: row.byteSize,
          sha256: row.sha256.toString('hex'),
          receivedAt: row.receivedAt.toISOString(),
          preview: {
            state: row.previewState,
            error: row.previewError,
            pages: pages.map(({ width, height }) => ({ width, height })),
            pageCount: row.pageCount,
          },
          reading: last ?? null,
        }
      })
    },
  )

  app.get<{ Params: { id: string; page: number } }>(
    '/api/receipts/:id/pages/:page',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Shows a page of a receipt',
        params: {
          type: 'object',
          required: ['id', 'page'],
          properties: { id: uuid, page: { type: 'integer', minimum: 1, maximum: MAX_PAGES } },
        },
        response: { 200: file('image/webp', 'The page as a picture'), 404: refusal('NOT_FOUND') },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { page, key } = await withCompany(deps.db, member.companyId, async (tx) => {
        const row = await visibleReceipt(tx, deps, member, request.params.id)
        const page = (await receiptPages(tx, row.id)).find((each) => each.page === request.params.page)
        if (!page) throw notFound()
        return { page, key: await companyKey(tx, deps.config.secretKey, member.companyId) }
      })
      const picture = await openStored(deps, key, page.objectKey)
      return reply.type('image/webp').header('content-length', page.byteSize).send(picture)
    },
  )

  app.get<{ Params: { id: string } }>(
    '/api/receipts/:id/original',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Downloads the file as it was sent',
        params: idParams,
        response: { 200: file('application/octet-stream', 'The file, as an attachment'), 404: refusal('NOT_FOUND') },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { row, key } = await withCompany(deps.db, member.companyId, async (tx) => ({
        row: await visibleReceipt(tx, deps, member, request.params.id),
        key: await companyKey(tx, deps.config.secretKey, member.companyId),
      }))
      const original = await openStored(deps, key, row.objectKey)
      return reply
        .type('application/octet-stream')
        .header('content-disposition', `attachment; filename="${row.id}.${EXTENSIONS[row.mediaType]}"`)
        .header('content-length', row.byteSize)
        .send(original)
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/api/receipts/:id',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Deletes a receipt of the caller that was never submitted',
        params: idParams,
        response: {
          204: { description: 'The receipt is deleted', type: 'null' },
          404: refusal('NOT_FOUND'),
          409: refusal('RECEIPT_LOCKED'),
        },
      },
    },
    async (request, reply) => {
      await deleteReceipt(deps, memberOf(request), request.params.id)
      return reply.code(204).send()
    },
  )
}

async function uploadRoute(app: FastifyInstance, deps: Deps): Promise<void> {
  const uploads = openUploads()
  app.removeAllContentTypeParsers()
  app.addContentTypeParser(SENT_TYPES, (_request, body, done) => done(null, body))

  app.post<{ Querystring: { id: string; name: string }; Body: Readable | undefined }>(
    '/api/receipts',
    {
      config: { access: 'expense.create' },
      schema: {
        summary: 'Sends a receipt',
        description:
          'The body is the file itself: a JPEG, a PNG, a WebP or a PDF of at most 20 MB. ' +
          'Sending the same file again under the same id answers the same receipt. ' +
          `A person sends at most ${MAX_OPEN_UPLOADS} files at once, each within five minutes.`,
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'name'],
          properties: {
            id: { ...uuid, description: 'Made by the client' },
            name: {
              type: 'string',
              description:
                'The name of the file. It is kept without its extension, which becomes that of the type of the file',
            },
          },
        },
        response: {
          200: sentAnswer('The receipt was there already'),
          201: sentAnswer('The receipt is stored'),
          400: refusal('INVALID_REQUEST'),
          409: refusal('ID_ALREADY_USED', 'TOO_MANY_LOOSE_RECEIPTS'),
          413: refusal('BODY_TOO_LARGE'),
          415: refusal('HEIC_NOT_SUPPORTED', 'UNSUPPORTED_MEDIA_TYPE'),
          422: refusal('FILE_EMPTY'),
          429: refusal('RATE_LIMITED'),
          507: refusal('STORAGE_FULL', 'COMPANY_STORAGE_FULL'),
        },
      },
    },
    async (request, reply) => {
      if (!request.body) throw new ApiError(422, 'FILE_EMPTY')
      const member = memberOf(request)
      const upload = uploadOf(request.body)
      // The database writes an id in lower case.
      const id = request.query.id.toLowerCase()
      const { name } = request.query
      const leave = uploads.enter(member.userId)
      if (!leave) {
        // It is not read to its end like the other refused ones: it would be as good as open.
        reply.header('connection', 'close')
        throw new ApiError(429, 'RATE_LIMITED', { retryAfter: OPEN_UPLOADS_WAIT })
      }
      try {
        if (name.trim() === '') throw new ApiError(400, 'INVALID_REQUEST')
        const { created, sameFileAs } = await receiveReceipt(deps, member, { id, name, upload })
        return reply.code(created === 'created' ? 201 : 200).send({ id, sameFileAs })
      } catch (error) {
        if (!(await upload.skipRest())) reply.header('connection', 'close')
        throw error
      } finally {
        leave()
      }
    },
  )
}
