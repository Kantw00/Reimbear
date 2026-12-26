import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Card } from './Card.tsx'

test('a card with a title is a named part of the page', () => {
  render(
    <Card title="Single sign-on">
      <p>Let your people sign in with the account they already have.</p>
    </Card>,
  )
  const card = screen.getByRole('region', { name: 'Single sign-on' })
  expect(card).toHaveTextContent('Let your people sign in with the account they already have.')
  expect(screen.getByRole('heading', { name: 'Single sign-on', level: 2 })).toBeInTheDocument()
})

test('the title takes the heading level of its place on the page', () => {
  render(
    <Card title="Second factor" titleLevel={3}>
      <p>Required for administrators.</p>
    </Card>,
  )
  expect(screen.getByRole('heading', { name: 'Second factor', level: 3 })).toBeInTheDocument()
})

test('a card without a title only groups its content', () => {
  render(
    <Card className="extra" data-testid="card">
      <p>You get back CHF 371.50</p>
    </Card>,
  )
  expect(screen.queryByRole('region')).toBeNull()
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByTestId('card')).toHaveClass('extra')
  expect(screen.getByTestId('card')).toHaveTextContent('You get back CHF 371.50')
})

test('a card passes the accessibility rules with and without a title', async () => {
  const { container } = render(
    <>
      <Card title="Single sign-on">
        <p>Let your people sign in with the account they already have.</p>
      </Card>
      <Card>
        <p>You get back CHF 371.50</p>
      </Card>
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
