import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { accountOfAda } from '../../../test/acme-answers.ts'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { sessionAnswers } from '../../../test/session-answers.ts'
import { i18n, type Language } from '../../i18n/index.ts'

const SOURCE = 'https://code.example.com/reimbear/1.2.3'
const about = { 'GET /api/about': () => json({ version: '1.2.3', sourceUrl: SOURCE }) }

const said: Record<Language, { open: string; text: string; source: string; notices: string }> = {
  en: {
    open: 'About Reimbear',
    text: 'Reimbear 1.2.3 is free software under the AGPL-3.0.',
    source: 'Source code of this version',
    notices: 'Licences of third-party software',
  },
  fr: {
    open: 'À propos de Reimbear',
    text: 'Reimbear 1.2.3 est un logiciel libre sous licence AGPL-3.0.',
    source: 'Code source de cette version',
    notices: 'Licences des logiciels tiers',
  },
  de: {
    open: 'Über Reimbear',
    text: 'Reimbear 1.2.3 ist freie Software unter der AGPL-3.0.',
    source: 'Quellcode dieser Version',
    notices: 'Lizenzen der Software von Dritten',
  },
  it: {
    open: 'Informazioni su Reimbear',
    text: 'Reimbear 1.2.3 è software libero con licenza AGPL-3.0.',
    source: 'Codice sorgente di questa versione',
    notices: 'Licenze del software di terzi',
  },
}

test('the account page ends with what Reimbear is, its source code and the licences of others', async () => {
  mockApi({ ...accountOfAda, ...about })
  renderApp('/account')
  const part = within(await screen.findByRole('region', { name: said.en.open }))
  expect(await part.findByText(said.en.text)).toBeInTheDocument()
  expect(part.getByRole('link', { name: said.en.source })).toHaveAttribute('href', SOURCE)
  expect(part.getByRole('link', { name: said.en.notices })).toHaveAttribute('href', '/THIRD-PARTY-NOTICES.txt')
  const parts = within(screen.getByRole('main')).getAllByRole('heading', { level: 2 })
  expect(parts.at(-1)).toHaveTextContent(said.en.open)
})

test.each(Object.keys(said) as Language[])('the sign-in page says it behind one link, in %s', async (language) => {
  await i18n.changeLanguage(language)
  const { calls } = mockApi({ ...sessionAnswers(null).answers, ...about })
  renderApp('/sign-in')
  const words = said[language]
  const open = await screen.findByRole('button', { name: words.open })
  expect(within(screen.getByRole('contentinfo')).getByRole('button', { name: words.open })).toBe(open)
  // Nothing is asked before somebody wants to know.
  expect(calls.map(({ key }) => key)).not.toContain('GET /api/about')

  await userEvent.click(open)
  const dialog = screen.getByRole('dialog', { name: words.open })
  expect(await within(dialog).findByText(words.text)).toBeInTheDocument()
  expect(within(dialog).getByRole('link', { name: words.source })).toHaveAttribute('href', SOURCE)
  expect(within(dialog).getByRole('link', { name: words.notices })).toBeInTheDocument()
  expect(await axeViolations(dialog)).toEqual([])

  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(open).toHaveFocus()
})

test('without an answer of the server, the licence and the notices are still there, and it says why', async () => {
  mockApi({ ...sessionAnswers(null).answers, 'GET /api/about': () => json({ code: 'SERVER_ERROR' }, 500) })
  renderApp('/sign-in')
  await userEvent.click(await screen.findByRole('button', { name: said.en.open }))
  const dialog = within(screen.getByRole('dialog'))
  await waitFor(() => expect(dialog.getByRole('alert')).not.toBeEmptyDOMElement())
  expect(dialog.getByText('Reimbear is free software under the AGPL-3.0.')).toBeInTheDocument()
  expect(dialog.getByRole('link', { name: said.en.notices })).toBeInTheDocument()
  expect(dialog.queryByRole('link', { name: said.en.source })).not.toBeInTheDocument()
})

test('only the sign-in page has the link: the other pages before the app keep to their task', async () => {
  mockApi(sessionAnswers(null).answers)
  renderApp('/password/forgot')
  await screen.findByLabelText('Email')
  expect(screen.queryByRole('button', { name: said.en.open })).not.toBeInTheDocument()
})
