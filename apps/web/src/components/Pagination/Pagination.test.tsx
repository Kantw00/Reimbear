import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Pagination, pagesToShow } from './Pagination.tsx'

test.each([
  [1, 1, [1]],
  [1, 5, [1, 2, 3, 4, 5]],
  [4, 7, [1, 2, 3, 4, 5, 6, 7]],
  [1, 12, [1, 2, 3, 4, 5, null, 12]],
  [3, 12, [1, 2, 3, 4, 5, null, 12]],
  [6, 12, [1, null, 5, 6, 7, null, 12]],
  [10, 12, [1, null, 8, 9, 10, 11, 12]],
  [12, 12, [1, null, 8, 9, 10, 11, 12]],
])('on page %i of %i, the pages shown are %j', (page, count, expected) => {
  expect(pagesToShow(page, count)).toEqual(expected)
})

test('the pages are a named navigation that marks the current page', () => {
  render(<Pagination page={3} pageCount={12} onPageChange={() => {}} />)
  const navigation = screen.getByRole('navigation', { name: 'Pages' })
  expect(within(navigation).getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
  expect(within(navigation).getByRole('button', { name: 'Page 4' })).not.toHaveAttribute('aria-current')
  // What a narrow screen shows instead of the numbers.
  expect(navigation).toHaveTextContent('Page 3 of 12')
})

test('the buttons ask for the previous page, the next page or a page by its number', async () => {
  const onPageChange = vi.fn()
  const user = userEvent.setup()
  render(<Pagination page={3} pageCount={12} onPageChange={onPageChange} />)

  await user.click(screen.getByRole('button', { name: 'Previous page' }))
  await user.click(screen.getByRole('button', { name: 'Next page' }))
  await user.click(screen.getByRole('button', { name: 'Page 12' }))
  expect(onPageChange.mock.calls).toEqual([[2], [4], [12]])
})

test('there is no previous page before the first, and no next page after the last', async () => {
  const onPageChange = vi.fn()
  const user = userEvent.setup()
  const { rerender } = render(<Pagination page={1} pageCount={3} onPageChange={onPageChange} />)
  expect(screen.getByRole('button', { name: 'Previous page' })).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('button', { name: 'Next page' })).not.toHaveAttribute('aria-disabled')
  await user.click(screen.getByRole('button', { name: 'Previous page' }))

  rerender(<Pagination page={3} pageCount={3} onPageChange={onPageChange} />)
  expect(screen.getByRole('button', { name: 'Next page' })).toHaveAttribute('aria-disabled', 'true')
  await user.click(screen.getByRole('button', { name: 'Next page' }))
  expect(onPageChange).not.toHaveBeenCalled()
})

function ThreePages() {
  const [page, setPage] = useState(2)
  return <Pagination page={page} pageCount={3} onPageChange={setPage} />
}

test('the focus stays on a button that has no further page', async () => {
  const user = userEvent.setup()
  render(<ThreePages />)
  const next = screen.getByRole('button', { name: 'Next page' })
  next.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
  expect(next).toHaveFocus()
  await user.tab({ shift: true })
  expect(screen.getByRole('button', { name: 'Page 3' })).toHaveFocus()
})

test('a list that fits on one page has no pagination', () => {
  const { container } = render(<Pagination page={1} pageCount={1} onPageChange={() => {}} />)
  expect(container).toBeEmptyDOMElement()
})

test('the texts follow the language', async () => {
  await i18n.changeLanguage('fr')
  render(<Pagination page={2} pageCount={3} onPageChange={() => {}} />)
  expect(screen.getByRole('navigation', { name: 'Pages' })).toHaveTextContent('Page 2 sur 3')
  expect(screen.getByRole('button', { name: 'Page précédente' })).toBeInTheDocument()
})

test('a pagination passes the accessibility rules', async () => {
  const { container } = render(<Pagination page={6} pageCount={12} onPageChange={() => {}} />)
  expect(await axeViolations(container)).toEqual([])
})
