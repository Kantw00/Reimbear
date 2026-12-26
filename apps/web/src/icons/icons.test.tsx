import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import * as icons from './index.ts'

const all = Object.entries(icons)

test('the approved set and the icons of the components are there', () => {
  expect(all.map(([name]) => name).sort()).toEqual(
    [
      ...['Receipt', 'Photo', 'Train', 'Meal', 'Hotel', 'Mileage', 'Submit', 'Approve', 'Refuse', 'Waiting'],
      ...['Export', 'Bank', 'People', 'Rules', 'Security', 'Search', 'Offline', 'Warning'],
      ...['Info', 'Show', 'Hide', 'ChevronDown', 'System', 'Light', 'Dark'],
      ...['Close', 'ChevronLeft', 'ChevronRight', 'Menu', 'Account', 'Company', 'Activity', 'SignOut'],
      ...['Category', 'Book', 'ZoomIn', 'ZoomOut', 'Rotate'],
    ]
      .map((name) => `${name}Icon`)
      .sort(),
  )
})

test.each(all)('%s is a line drawing in the colour of the text, hidden from screen readers', (_name, Icon) => {
  const { container } = render(<Icon />)
  const svg = container.querySelector('svg')
  expect(svg).toHaveAttribute('viewBox', '0 0 24 24')
  expect(svg).toHaveAttribute('stroke', 'currentColor')
  expect(svg).toHaveAttribute('stroke-width', '2')
  expect(svg).toHaveAttribute('stroke-linecap', 'round')
  expect(svg).toHaveAttribute('stroke-linejoin', 'round')
  expect(svg).toHaveAttribute('fill', 'none')
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  expect(container.querySelectorAll('[fill], [stroke]')).toHaveLength(1)
})

test('an icon is 24 px wide unless a size is given', () => {
  const { container, rerender } = render(<icons.ApproveIcon />)
  expect(container.querySelector('svg')).toHaveAttribute('width', '24')
  rerender(<icons.ApproveIcon size={56} />)
  expect(container.querySelector('svg')).toHaveAttribute('width', '56')
  expect(container.querySelector('svg')).toHaveAttribute('height', '56')
})
