import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Avatar, initials } from './Avatar.tsx'

test.each([
  ['Mia Keller', 'MK'],
  ['Anna Maria Rossi', 'AR'],
  ['luc morel', 'LM'],
  ['Élodie Ühlmann', 'ÉÜ'],
  ['Jean-Luc Morel', 'JM'],
  ['  Jonas   Weber ', 'JW'],
  ['Mia', 'M'],
  ['', ''],
])('the initials of "%s" are "%s"', (name, expected) => {
  expect(initials(name)).toBe(expected)
})

test('an avatar shows the initials and is named by the whole name', () => {
  render(<Avatar name="Mia Keller" />)
  const avatar = screen.getByRole('img', { name: 'Mia Keller' })
  // The style sheet draws the initials from this attribute.
  expect(avatar).toHaveAttribute('data-initials', 'MK')
  expect(avatar).toBeEmptyDOMElement()
})

test('beside the name, an avatar is only a picture', () => {
  const { container } = render(
    <p>
      <Avatar name="Mia Keller" decorative /> Mia Keller
    </p>,
  )
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(container.querySelector('[aria-hidden="true"]')).toHaveAttribute('data-initials', 'MK')
})

test('an avatar has three sizes', () => {
  const { container } = render(
    <>
      <Avatar name="Mia Keller" size="small" />
      <Avatar name="Mia Keller" />
      <Avatar name="Mia Keller" size="large" />
    </>,
  )
  const classes = [...container.querySelectorAll('[role="img"]')].map((avatar) => avatar.className)
  expect(new Set(classes).size).toBe(3)
})

test('avatars pass the accessibility rules', async () => {
  const { container } = render(
    <>
      <Avatar name="Mia Keller" />
      <Avatar name="Luc Morel" decorative size="small" />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
