import { ALL_PERMISSIONS } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { activityOfAcme, ada, eve, eventsOf } from '../../../test/acme-answers.ts'
import { json, mockApi } from '../../../test/api-mock.ts'
import { renderApp as renderAt } from '../../../test/render-app.tsx'
import { sentenceKeyOf } from './activity/sentences.ts'

/** The one alert of the page itself. Another waits, empty, for the messages at the edge of the screen. */
const alertOfPage = async () => within(await screen.findByRole('main')).findByRole('alert')
const [event] = eventsOf(1)
const showing = (...events: object[]) => ({
  ...activityOfAcme,
  'GET /api/audit-events': () => json({ events: events.map((one, index) => ({ ...event, seq: 9 - index, ...one })) }),
})
const byAda = `${ada.name}${ada.email}`
const cellsOf = (row: HTMLElement) => [...row.children].map((cell) => cell.lastChild?.textContent)

test('each event says when, who, what and to whom', async () => {
  mockApi(
    showing(
      {},
      { action: 'member.emergency-access-changed', data: { emergencyAccess: true } },
      { action: 'sso.required-changed', targetName: null, targetEmail: null, data: { ssoRequired: false } },
      { action: 'company.settings-changed', targetName: null, targetEmail: null, data: { locale: 'de' } },
      {
        action: 'something.new',
        targetName: null,
        targetEmail: null,
        actorId: null,
        actorName: null,
        actorEmail: null,
        data: {},
      },
      {
        ...{ action: 'account.name.changed', targetName: null, targetEmail: null },
        data: { previousName: 'Ada Admin', name: 'Eve Employee' },
      },
    ),
  )
  renderAt('/activity')
  await screen.findByText('Roles changed')
  const [, ...rows] = screen.getAllByRole('row')
  expect(rows[0]).toHaveTextContent(/12 Mar 2026/)
  expect(rows.map((row) => cellsOf(row).slice(1))).toEqual([
    // Anyone can take the name of someone else, and nobody their address.
    [byAda, 'Roles changed', `Eve Employee (${eve.email}): Employee, Manager`],
    [byAda, 'Emergency access changed', `Eve Employee (${eve.email}): given`],
    [byAda, 'Single sign-on no longer required', undefined],
    [byAda, 'Company settings changed', 'Language: Deutsch'],
    ['Reimbear', 'something.new', undefined],
    [byAda, 'Name changed', 'From Ada Admin to Eve Employee'],
  ])
})

test('the time of an event is that of the company, wherever the device is', async () => {
  mockApi({
    ...showing({ occurredAt: '2026-03-11T22:30:00.000Z' }),
    'GET /api/companies/current': () => json({ country: 'CY' }),
  })
  renderAt('/activity')
  // It is two hours later in Nicosia than in Greenwich.
  expect(await screen.findByText('12 Mar 2026, 00:30')).toBeInTheDocument()
})

test('the next page starts before the last event shown', async () => {
  const asked: (string | null)[] = []
  mockApi({
    ...activityOfAcme,
    'GET /api/audit-events': (_, request) => {
      const before = new URL(request.url).searchParams.get('before')
      asked.push(before)
      return json({ events: eventsOf(before === null ? 120 : Number(before) - 1) })
    },
  })
  renderAt('/activity')
  const next = await screen.findByRole('button', { name: 'Next page' })
  expect(screen.getAllByRole('row')).toHaveLength(51)
  await userEvent.click(next)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page'))
  await userEvent.click(next)
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(21))
  // The last event of page 1 is 71, and the one of page 2 is 21.
  expect(asked).toEqual([null, '71', '21'])
  // There is no fourth page, and the focus stays where the person is.
  expect(next).toHaveAttribute('aria-disabled', 'true')
  expect(next).toHaveFocus()
})

test('a check says that the log is whole, or which entry is not', async () => {
  let answer: object = { ok: true }
  mockApi({ ...activityOfAcme, 'GET /api/audit-events/check': () => json(answer) })
  renderAt('/activity')
  await screen.findAllByRole('row')
  await userEvent.click(screen.getByRole('button', { name: 'Check the log' }))
  expect(await screen.findByText('The log is complete and unchanged.')).toBeInTheDocument()
  answer = { ok: false, brokenAt: 2 }
  await userEvent.click(screen.getByRole('button', { name: 'Check the log' }))
  const alert = await alertOfPage()
  expect(alert).toHaveTextContent('The log was changed from outside Reimbear')
  expect(within(alert).getByText(/Entry 2 of 3 is not as it was written/)).toBeInTheDocument()
})

const sources = import.meta.glob<string>(
  ['../../../../api/src/**/*.ts', '../../../../../packages/core/src/workflow.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
)
const sourceOf = (end: string) => {
  const [, text] = Object.entries(sources).find(([path]) => path.endsWith(end)) ?? []
  if (text === undefined) throw new Error(`There is no file ${end}`)
  return text
}
/** The values of a type that is a union of texts. */
const unionOf = (text: string, name: string) => {
  const [, union = ''] = new RegExp(String.raw`type ${name} =([^\n]*(?:\n\s+\|?[^\n]*)*)`).exec(text) ?? []
  return [...union.matchAll(/'([^']+)'/g)].map(([, value]) => value as string)
}

/** Every action that the API records: those that it names, and those that it puts together from two parts. */
function recordedActions(): string[] {
  const ofAccounts = unionOf(sourceOf('/jobs/outbox.ts'), 'AccountAction')
  // What has the form of an action and is none. Any other such text needs a sentence, or a place here.
  const others = new Set([
    ...ofAccounts,
    ...ALL_PERMISSIONS,
    ...unionOf(sourceOf('/jobs/queue.ts'), 'QueueName'),
    'data.json',
    'index.html',
    'package.json',
    'reimbear.setup',
    'version.json',
  ] as string[])
  const named = Object.values(sources).flatMap((text) =>
    [...text.matchAll(/(?<![\w.-])'([a-z]+(?:-[a-z]+)*\.[a-z]+(?:-[a-z]+)*)'/g)].map(([, action]) => action as string),
  )
  const partsOf: Record<string, string[]> = {
    account: ofAccounts,
    report: unionOf(sourceOf('/core/src/workflow.ts'), 'ReportAction'),
    'bank-account': ['confirmed', 'refused'],
  }
  const composed = Object.values(sources).flatMap((text) =>
    [...text.matchAll(/action: `([a-z-]+)\.\$\{/g)].flatMap(([, group = '']) => {
      const parts = partsOf[group]
      if (parts === undefined) throw new Error(`The test does not know what follows "${group}."`)
      return parts.map((part) => `${group}.${part}`)
    }),
  )
  return [...new Set([...named.filter((action) => !others.has(action)), ...composed])].sort()
}

test('every action that the API records has a sentence', () => {
  const actions = recordedActions()
  expect(actions).toEqual(
    expect.arrayContaining(['company.created', 'sso.required-changed', 'account.password.changed', 'report.submit']),
  )
  expect(actions.filter((action) => sentenceKeyOf(action, { ssoRequired: true }) === null)).toEqual([])
})
