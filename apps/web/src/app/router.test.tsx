import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, test } from 'vitest'
import { axeViolations } from '../../test/axe.ts'
import { i18n } from '../i18n/index.ts'
import { routes } from './router.tsx'

function renderAt(address: string) {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [address] })} />)
}

test('an address without a page says so and offers the way home', async () => {
  const { container } = renderAt('/nowhere')
  expect(screen.getByRole('heading', { level: 1, name: 'This page does not exist' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
  expect(document.title).toBe('This page does not exist – Reimbear')
  expect(await axeViolations(container)).toEqual([])
})

test('the page follows the language', async () => {
  await i18n.changeLanguage('de')
  renderAt('/nowhere')
  expect(screen.getByRole('heading', { level: 1, name: 'Diese Seite gibt es nicht' })).toBeInTheDocument()
  expect(document.title).toBe('Diese Seite gibt es nicht – Reimbear')
})

test('the component gallery is not an address outside development', () => {
  expect(routes.map((route) => route.path)).toEqual(['*'])
  renderAt('/dev/components')
  expect(screen.getByRole('heading', { level: 1, name: 'This page does not exist' })).toBeInTheDocument()
})
