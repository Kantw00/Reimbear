import { expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { buildServer } from '../src/server.ts'
import { valid } from './valid-env.ts'

test('health and OpenAPI respond', async () => {
  const app = await buildServer(loadConfig(valid))
  expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' })
  expect((await app.inject('/api/openapi.json')).json().openapi).toMatch(/^3\.1/)
})

test('the OpenAPI document describes the API at its public URL', async () => {
  const app = await buildServer(loadConfig(valid))
  const document = (await app.inject('/api/openapi.json')).json()
  expect(document.servers).toEqual([{ url: 'https://reimbear.example' }])
  expect(Object.keys(document.paths)).toEqual(['/api/health'])
  const response = document.paths['/api/health'].get.responses['200']
  expect(response.description).toBe('The server is running')
  expect(response.content['application/json'].schema).toMatchObject({
    type: 'object',
    required: ['status'],
    properties: { status: { type: 'string', enum: ['ok'] } },
  })
})
