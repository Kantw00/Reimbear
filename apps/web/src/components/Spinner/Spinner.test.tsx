import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Spinner } from './Spinner.tsx'

test('a spinner tells a screen reader that something is loading, in the language of the page', async () => {
  const { rerender } = render(<Spinner />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading')

  await i18n.changeLanguage('fr')
  rerender(<Spinner />)
  expect(screen.getByRole('status')).toHaveTextContent('Chargement')
})

test('a spinner can say what is loading', () => {
  render(<Spinner label="Loading the members" />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading the members')
})

test('a spinner beside a text that already says it is only a picture', () => {
  const { container } = render(<Spinner decorative />)
  expect(screen.queryByRole('status')).toBeNull()
  expect(container).toHaveTextContent('')
  expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
})

test('a spinner takes the size it is given', () => {
  const { container } = render(<Spinner size={40} />)
  expect(container.querySelector('svg')).toHaveAttribute('width', '40')
  expect(container.querySelector('svg')).toHaveAttribute('height', '40')
})

test('a spinner passes the accessibility rules', async () => {
  const { container } = render(
    <>
      <Spinner />
      <Spinner label="Loading the members" size={40} />
      <Spinner decorative />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
