import Fastify from 'fastify'
import pg from 'pg'
import { expect, test } from 'vitest'
import { ApiError, refusal, sqlstateOf } from '../src/errors.ts'

test('an API error holds its status, its code and what else the answer says', () => {
  const error = new ApiError(429, 'RATE_LIMITED', { retryAfter: 30 })
  expect(error).toBeInstanceOf(Error)
  expect(error).toMatchObject({ statusCode: 429, code: 'RATE_LIMITED', extra: { retryAfter: 30 } })
  expect(new ApiError(404, 'NOT_FOUND').extra).toEqual({})
})

test('the schema of a refusal lets its code through', async () => {
  const app = Fastify()
  app.get('/', { schema: { response: { 409: refusal('ALREADY_SET_UP', 'SETUP_NEEDED') } } }, (_request, reply) =>
    reply.code(409).send({ code: 'SETUP_NEEDED' }),
  )
  try {
    expect((await app.inject('/')).json()).toEqual({ code: 'SETUP_NEEDED' })
  } finally {
    await app.close()
  }
})

test('the SQLSTATE is found behind the errors that wrap it, and no other code passes for one', () => {
  const refused = new pg.DatabaseError('The company would have no administrator', 0, 'error')
  refused.code = 'RB001'
  expect(sqlstateOf(refused)).toBe('RB001')
  expect(sqlstateOf(new Error('The request failed', { cause: new Error('Failed query', { cause: refused }) }))).toBe(
    'RB001',
  )
  // Five characters, like a SQLSTATE, and an error of the network.
  expect(sqlstateOf(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).toBeUndefined()
  for (const value of [undefined, null, 'RB001', new Error('Other')]) expect(sqlstateOf(value)).toBeUndefined()
  const circular = new Error('Circular')
  circular.cause = circular
  expect(sqlstateOf(circular)).toBeUndefined()
})
