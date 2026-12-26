import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Alert } from './Alert.tsx'

test('a problem interrupts a screen reader, a piece of news waits its turn', () => {
  render(
    <>
      <Alert kind="danger">The file is larger than 20 MB. Choose a smaller one.</Alert>
      <Alert kind="warning">Your session ends in two minutes.</Alert>
      <Alert kind="success">The invitation was sent.</Alert>
      <Alert kind="info">Single sign-on is not set up yet.</Alert>
    </>,
  )
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
    'ErrorThe file is larger than 20 MB. Choose a smaller one.',
    'WarningYour session ends in two minutes.',
  ])
  expect(screen.getAllByRole('status').map((status) => status.textContent)).toEqual([
    'SuccessThe invitation was sent.',
    'InformationSingle sign-on is not set up yet.',
  ])
})

test('an alert is information unless a kind is given', () => {
  render(<Alert>Single sign-on is not set up yet.</Alert>)
  expect(screen.getByRole('status')).toHaveTextContent('Information')
})

test('an alert never relies on its colour: it has an icon and says its kind in the language of the page', async () => {
  await i18n.changeLanguage('it')
  render(<Alert kind="danger">Il file supera i 20 MB.</Alert>)
  expect(screen.getByRole('alert')).toHaveTextContent('Errore')
  expect(screen.getByRole('alert').querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
})

test('a title stands above the text', () => {
  render(
    <Alert kind="success" title="Report approved">
      CHF 371.50 will be in the next payment batch.
    </Alert>,
  )
  expect(screen.getByRole('status')).toHaveTextContent('Report approved')
  expect(screen.getByText('Report approved').tagName).toBe('STRONG')
  expect(screen.getByRole('status')).toHaveTextContent('CHF 371.50 will be in the next payment batch.')
})

test('every kind of alert passes the accessibility rules', async () => {
  const { container } = render(
    <>
      <Alert>Single sign-on is not set up yet.</Alert>
      <Alert kind="success" title="Report approved">
        CHF 371.50 will be in the next payment batch.
      </Alert>
      <Alert kind="warning">Your session ends in two minutes.</Alert>
      <Alert kind="danger" title="Receipt not sent">
        The file is larger than 20 MB. Choose a smaller one.
      </Alert>
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
