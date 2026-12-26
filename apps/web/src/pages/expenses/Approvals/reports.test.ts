import { expect, test } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { approveTogether } from './reports.ts'
import { waiting } from './testReports.ts'

test('more than the server takes at once are sent in parts, and what a part did is known when the next one fails', async () => {
  let parts = 0
  const { calls } = mockApi({
    'POST /api/approvals/approve': (body) => {
      parts += 1
      if (parts === 2) return json({ code: 'SERVER_ERROR' }, 500)
      const { reports } = body as { reports: { id: string }[] }
      return json({ results: reports.map(({ id }) => ({ id, code: null })) })
    },
  })
  const { results, problem } = await approveTogether(
    Array.from({ length: 51 }, (_, index) => waiting({ id: `report ${index}` })),
  )
  expect(calls.map(({ body }) => (body as { reports: unknown[] }).reports.length)).toEqual([50, 1])
  expect([results.size, results.has('report 50'), problem]).toEqual([50, false, 'SERVER_ERROR'])
})
