import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Skeleton } from './Skeleton.tsx'

test('a skeleton is a picture of what is coming, hidden from screen readers', () => {
  const { container } = render(<Skeleton />)
  expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  expect(container).toHaveTextContent('')
})

test('a skeleton of a paragraph has one bar per line', () => {
  const { container } = render(<Skeleton lines={3} />)
  expect(container.firstElementChild?.children).toHaveLength(3)
})

test('a skeleton takes the size of what it stands for', () => {
  const { container } = render(<Skeleton shape="block" width="12rem" height={120} />)
  const { style } = container.firstElementChild as HTMLElement
  expect([style.width, style.height]).toEqual(['12rem', '120px'])
})

test('a skeleton passes the accessibility rules in each shape', async () => {
  const { container } = render(
    <>
      <Skeleton />
      <Skeleton lines={3} />
      <Skeleton shape="block" height={120} />
      <Skeleton shape="circle" width={44} height={44} />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
