import { ALL_PERMISSIONS, type Permission } from '@reimbear/core'
import type { FastifyInstance, FastifySchema } from 'fastify'
import type { Member } from './guard.ts'
import type { RateLimitRule } from './rate-limit.ts'
import type { SessionInfo } from './sessions.ts'

const RULES_WITHOUT_PERMISSION = [
  'public',
  'session:any',
  'session:pending',
  'session',
  'session:password',
  'member',
] as const

/**
 * Who may call a route. The guard refuses everyone else before the body is read.
 *
 * - `public`: anyone.
 * - `session:any`: any session, also one that still owes the second factor.
 * - `session:pending`: only a session that still owes the second factor.
 * - `session`: a session that owes nothing.
 * - `session:password`: the same, opened with a password and not with an identity provider.
 * - `member`: the same as `session`, by a member of the company that `X-Company-Id` names.
 * - A permission: such a member, whose roles give it.
 */
export type Access = (typeof RULES_WITHOUT_PERMISSION)[number] | Permission

const ACCESS_RULES: ReadonlySet<unknown> = new Set<Access>([...RULES_WITHOUT_PERMISSION, ...ALL_PERMISSIONS])

/** The guard would refuse everyone for a value that is not one of these, and nothing would say why. */
function isAccess(value: unknown): value is Access {
  return ACCESS_RULES.has(value)
}

/**
 * At most `max` attempts in `windowSeconds` from one client address. With `failures`, an answer below 400 does not
 * count, unless the route sets `isMiss`, and neither does a refusal by another limit. Requests then wait while `max` of
 * them are under way, and there are at most `ATTEMPTS_OF_CLIENT` of them, whatever the answers.
 */
export type RouteRateLimit = { max: number; windowSeconds: number; counts: 'all' | 'failures' }

const DECLARED_ROUTES = Symbol('declared routes')

type DeclaredRoute = {
  method: string
  url: string
  access: Access
  crossSite: boolean
  rateLimit: RouteRateLimit | undefined
  personLimit: RateLimitRule | undefined
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Every route declares it. The server does not start with one that does not. */
    access?: Access
    /** Lets other sites send a change to this route, as an identity provider does with a form. */
    crossSite?: boolean
    /** Required of a public route that changes something, and of a route that takes a password. */
    rateLimit?: RouteRateLimit
    /**
     * For a route of a company: how many requests one person sends there. Routes whose rules have one name count
     * together, and a request that only reads does not count.
     */
    personLimit?: RateLimitRule
  }

  interface FastifyRequest {
    /** Set unless the route is public. */
    session?: SessionInfo
    /** Set when the access of the route is `member` or a permission. */
    member?: Member
    /** Set by a route whose answer is a success in form only, such as a search that found nothing: it is a failure. */
    isMiss?: boolean
  }

  interface FastifyInstance {
    [DECLARED_ROUTES]: (Omit<DeclaredRoute, 'access'> & { access: Access | undefined })[]
  }
}

/** Methods that change nothing, and that a browser may therefore send for another site. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

export function changesState(method: string): boolean {
  return !SAFE_METHODS.has(method)
}

/**
 * Refuses, from now on, to add a route that breaks a rule of this file, which stops the start of the server. Call it
 * before any route is added.
 */
export function registerAccessRules(app: FastifyInstance): void {
  app.decorate(DECLARED_ROUTES, [])
  app.addHook('onRoute', ({ method: methods, url, config = {}, schema = {} }) => {
    const { crossSite = false, rateLimit, personLimit } = config
    const access = isAccess(config.access) ? config.access : undefined
    for (const method of [methods].flat()) {
      app[DECLARED_ROUTES].push({ method, url, access, crossSite, rateLimit, personLimit })
      const refuse = (problem: string) => {
        throw new Error(`Route ${method} ${url} ${problem}`)
      }
      if (config.access === undefined) refuse('does not declare its access')
      if (access === undefined) refuse('declares an access that does not exist')
      if (access === 'public' && changesState(method) && !rateLimit) refuse('is public and has no rate limit')
      if (personLimit && (access === 'public' || access?.startsWith('session'))) {
        refuse('counts per person and does not know the person in a company')
      }
      if (!rateLimit && takesPassword(schema.body)) refuse('takes a password and has no rate limit')
      // Fastify checks only the types that such a map lists, and lets a body of any other type through unchecked.
      if (isRecord(schema.body) && 'content' in schema.body) refuse('declares its body per content type')
      if ([...inputSchemas(schema), schema.params].some(describesNames)) {
        refuse('has a schema with patternProperties or propertyNames')
      }
      if (!inputSchemas(schema).every(isClosed)) refuse('has an open schema')
    }
  })
}

/** Every route of the server. */
export function declaredRoutes(app: FastifyInstance): DeclaredRoute[] {
  return app[DECLARED_ROUTES].flatMap(({ access, ...route }) => (access === undefined ? [] : [{ ...route, access }]))
}

/** The routes that no rule protects, as `<METHOD> <url>`. Always empty on a server that started. */
export function routesWithoutAccessRule(app: FastifyInstance): string[] {
  return app[DECLARED_ROUTES].filter(({ access }) => access === undefined).map(({ method, url }) => `${method} ${url}`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The schemas of what a client writes freely: the body and the query. */
function inputSchemas({ body, querystring, query }: FastifySchema & { query?: unknown }): unknown[] {
  return [body, querystring, query].filter((schema) => schema !== undefined)
}

/** Tells whether a schema names a field for a password that the person has now, at any depth. */
function takesPassword(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.some(takesPassword)
  if (!isRecord(schema)) return false
  const { properties } = schema
  if (isRecord(properties) && ('password' in properties || 'currentPassword' in properties)) return true
  return Object.values(schema).some(takesPassword)
}

/** The keywords whose value maps names, which are not keywords themselves, to schemas. */
const SCHEMA_MAPS: ReadonlySet<string> = new Set(['properties', '$defs', 'definitions', 'dependentSchemas'])

/**
 * Tells whether a schema describes the names of properties instead of listing them, at any depth. A pattern such as
 * `.*` accepts every property, and what a pattern accepts cannot be told from reading it.
 */
function describesNames(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.some(describesNames)
  if (!isRecord(schema)) return false
  if ('patternProperties' in schema || 'propertyNames' in schema) return true
  return Object.entries(schema).some(([keyword, value]) =>
    SCHEMA_MAPS.has(keyword) && isRecord(value) ? Object.values(value).some(describesNames) : describesNames(value),
  )
}

/**
 * Tells whether a schema refuses every property that it does not declare, at every depth. What this cannot tell, such as
 * a schema without a type or behind a reference, counts as open.
 */
function isClosed(schema: unknown): boolean {
  if (!isRecord(schema)) return schema === false
  if ('const' in schema || 'enum' in schema) return true
  const { oneOf, anyOf, allOf } = schema
  // A value that must match one of several closed schemas, or all of some of which one is closed, has no room left.
  if ([oneOf, anyOf].some((list) => Array.isArray(list) && list.length > 0 && list.every(isClosed))) return true
  if (Array.isArray(allOf) && allOf.some(isClosed)) return true

  const accepts = (type: string) => schema.type === undefined || [schema.type].flat().includes(type)
  if (accepts('array') && !isClosed(schema.items)) return false
  if (!accepts('object')) return true
  const { properties = {} } = schema
  return schema.additionalProperties === false && Object.values(properties as object).every(isClosed)
}
