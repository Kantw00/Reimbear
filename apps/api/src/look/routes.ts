import { companyTheme, LookRefused, reimbearTheme } from '@reimbear/theme'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { TOLD_TO_OTHERS } from '../auth/person-limits.ts'
import { memberOf, notFound } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { ApiError, limitReached, refusal } from '../errors.ts'
import { nullableUuid, uuid } from '../id-schema.ts'
import {
  ASSET_KINDS,
  type AssetKind,
  addAsset,
  draftAsset,
  type FullLook,
  lookCompany,
  publishedAsset,
  publishLook,
  readDraft,
  readPublished,
  resetLook,
  saveDraft,
} from './service.ts'

const IMAGE_MAX_BYTES = 2_000_000

const nullable = (schema: { type: string }) => ({ ...schema, type: [schema.type, 'null'] })
const text = { type: 'string' }
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }

/** An object with exactly these properties. */
const closed = (properties: Record<string, object>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})

const assets = {
  description: 'The id of the image of each kind',
  ...closed(Object.fromEntries(ASSET_KINDS.map((kind) => [kind, nullableUuid]))),
}

const look = closed({
  name: nullable(text),
  primary: nullable(color),
  accent: nullable(color),
  welcome: nullable(text),
  footer: nullable(text),
  showBear: { type: 'boolean' },
  assets,
})

const tokens = closed(Object.fromEntries(Object.keys(reimbearTheme.colors.light).map((token) => [token, color])))

const draftAnswer = closed({
  draft: look,
  adjusted: {
    description: 'The colours that are hard to read, and the shades that take their place',
    type: 'array',
    items: closed({ mode: { type: 'string', enum: ['light', 'dark'] }, token: text, from: color, to: color }),
  },
})

const publicLook = {
  description: 'The published look. Only `version`, which is 0, for a company that has the look of Reimbear',
  type: 'object',
  required: ['version'],
  properties: {
    name: text,
    colours: closed({ light: tokens, dark: tokens }),
    assets,
    welcome: nullable(text),
    showBear: { type: 'boolean' },
    version: { type: 'integer' },
  },
}

const ofCompany = {
  type: 'object',
  additionalProperties: false,
  properties: { company: { description: 'May be left out where there is one company only', ...uuid } },
}

const imageAnswers = {
  200: { description: 'The image', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } },
  400: refusal('INVALID_REQUEST'),
  404: refusal('NOT_FOUND'),
}

/** What a browser gets is a picture, whatever is in it, and is for the pages of Reimbear alone. */
function sendImage(reply: FastifyReply, id: string, image: Buffer | null): FastifyReply {
  if (image === null) throw notFound()
  return reply
    .headers({
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      // The name for whoever saves it: nothing of the one that it was sent with is kept.
      'content-disposition': `inline; filename="${id}.png"`,
    })
    .type('image/png')
    .send(image)
}

const PUBLIC = { access: 'public' } as const
const ADMINISTRATORS = { access: 'settings.manage' } as const

/** Adds the routes of the look of a company. */
export async function lookRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { company?: string } }>(
    '/api/look',
    {
      config: PUBLIC,
      schema: {
        summary: 'Reads the published look of a company',
        querystring: ofCompany,
        response: { 200: publicLook, 400: refusal('INVALID_REQUEST') },
      },
    },
    async (request) => {
      const company = await lookCompany(deps, request.query.company)
      const published = company === null ? null : await readPublished(deps, company)
      if (published === null) return { version: 0 }
      const { look, version } = published
      const { name, colors } = companyTheme(look).theme
      // The end of the emails is for those who get them.
      const { assets, welcome, showBear } = look
      return { name, colours: colors, assets, welcome, showBear, version }
    },
  )

  app.get<{ Params: { id: string }; Querystring: { company?: string } }>(
    '/api/look/assets/:id',
    {
      config: PUBLIC,
      schema: {
        summary: 'Reads an image of the published look of a company',
        params: closed({ id: uuid }),
        querystring: ofCompany,
        response: imageAnswers,
      },
    },
    async (request, reply) => {
      const company = await lookCompany(deps, request.query.company)
      const image = company === null ? null : await publishedAsset(deps, company, request.params.id)
      return sendImage(reply, request.params.id, image)
    },
  )

  app.get(
    '/api/look/draft',
    {
      config: ADMINISTRATORS,
      schema: { summary: 'Reads the look that is being prepared', response: { 200: draftAnswer } },
    },
    async (request) => readDraft(deps, memberOf(request).companyId),
  )

  app.get<{ Params: { id: string } }>(
    '/api/look/draft/assets/:id',
    {
      config: ADMINISTRATORS,
      schema: {
        summary: 'Reads an image of the look that is being prepared, or one that was sent for it',
        params: closed({ id: uuid }),
        response: imageAnswers,
      },
    },
    async (request, reply) => {
      const { id } = request.params
      return sendImage(reply, id, await draftAsset(deps, memberOf(request).companyId, id))
    },
  )

  app.put<{ Body: FullLook }>(
    '/api/look/draft',
    {
      config: ADMINISTRATORS,
      schema: {
        summary: 'Replaces the look that is being prepared',
        body: look,
        response: { 200: draftAnswer, 400: refusal('INVALID_REQUEST'), 422: refusal('UNKNOWN_IMAGE') },
      },
    },
    async (request) => {
      try {
        return await saveDraft(deps, memberOf(request), request.body)
      } catch (error) {
        throw error instanceof LookRefused ? new ApiError(400, 'INVALID_REQUEST') : error
      }
    },
  )

  const publication = closed({ version: { type: 'integer' } })
  app.post(
    '/api/look/publish',
    {
      config: { ...ADMINISTRATORS, personLimit: TOLD_TO_OTHERS },
      schema: { summary: 'Shows the look that was prepared to everyone', response: { 200: publication } },
    },
    async (request) => ({ version: await publishLook(deps, memberOf(request)) }),
  )

  app.post(
    '/api/look/reset',
    {
      config: { ...ADMINISTRATORS, personLimit: TOLD_TO_OTHERS },
      schema: { summary: 'Returns to the look of Reimbear', response: { 200: publication } },
    },
    async (request) => {
      await resetLook(deps, memberOf(request))
      return { version: 0 }
    },
  )

  await app.register(async (scope) => uploadRoute(scope, deps))
}

/** The route whose body is a file, apart from the others: it takes bytes of any type, and reads the type from them. */
async function uploadRoute(app: FastifyInstance, deps: Deps): Promise<void> {
  app.removeAllContentTypeParsers()
  app.addContentTypeParser('*', { parseAs: 'buffer' }, async (_request: unknown, body: Buffer) => body)

  app.post<{ Querystring: { kind: AssetKind } }>(
    '/api/look/assets',
    {
      config: ADMINISTRATORS,
      bodyLimit: IMAGE_MAX_BYTES,
      schema: {
        summary: 'Sends an image for the look: the body is a PNG, a JPEG or a WebP of at most 2 MB',
        querystring: closed({ kind: { type: 'string', enum: ASSET_KINDS } }),
        response: {
          201: closed({ id: uuid, width: { type: 'integer' }, height: { type: 'integer' } }),
          400: refusal('INVALID_REQUEST'),
          413: refusal('BODY_TOO_LARGE'),
          415: refusal('UNSUPPORTED_MEDIA_TYPE'),
          422: refusal('IMAGE_REFUSED'),
          429: limitReached(),
          503: refusal('PREVIEW_UNAVAILABLE'),
          507: refusal('STORAGE_FULL', 'COMPANY_STORAGE_FULL'),
        },
      },
    },
    async (request, reply) => {
      const file = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
      return reply.code(201).send(await addAsset(deps, memberOf(request), request.query.kind, file))
    },
  )
}
