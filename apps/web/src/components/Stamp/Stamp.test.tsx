import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Stamp } from './Stamp.tsx'

test('a stamp is a picture: the screen says in words what went well', async () => {
  const { container } = render(<Stamp />)
  const stamp = container.firstElementChild
  expect(stamp).toHaveAttribute('aria-hidden', 'true')
  expect(stamp?.querySelector('svg')).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

test('a stamp takes the size it is given, and leaves it to the style sheet otherwise', () => {
  const { container, rerender } = render(<Stamp />)
  expect(container.firstElementChild).not.toHaveAttribute('style')
  rerender(<Stamp size={56} />)
  expect(container.firstElementChild).toHaveStyle({ width: '56px', height: '56px' })
})
