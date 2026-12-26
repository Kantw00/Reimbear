import { once } from 'node:events'
import { Agent, get, type IncomingMessage } from 'node:http'
import { PassThrough } from 'node:stream'
import { text } from 'node:stream/consumers'
import Fastify from 'fastify'
import { expect, onTestFinished, test } from 'vitest'
import { closeConnectionsOnStop } from '../src/connections.ts'

test('an answer whose headers had left before the stop ends in full, then its connection closes', async () => {
  const app = Fastify()
  const stopping = closeConnectionsOnStop(app)
  const body = new PassThrough()
  app.get('/parts', (_request, reply) => reply.send(body))
  await app.listen({ host: '127.0.0.1', port: 0 })
  const agent = new Agent({ keepAlive: true })
  onTestFinished(async () => {
    agent.destroy()
    await app.close()
  })

  body.write('first, ')
  const [answer] = (await once(get(`${app.listeningOrigin}/parts`, { agent }), 'response')) as [IncomingMessage]
  expect(answer.headers.connection).toBe('keep-alive')
  const received = text(answer)

  stopping()
  let closed = false
  const closing = app.close().then(() => {
    closed = true
  })
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(closed).toBe(false)

  body.end('last')
  expect(await received).toBe('first, last')
  const endedAt = Date.now()
  await closing
  expect(Date.now() - endedAt).toBeLessThan(2_000)
})
