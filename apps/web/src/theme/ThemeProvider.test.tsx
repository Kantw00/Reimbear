import { reimbearTheme } from '@reimbear/theme'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { stubSystemTheme } from '../../test/system-theme.ts'
import { ThemeProvider, useTheme } from './ThemeProvider.tsx'

afterEach(() => vi.unstubAllGlobals())

function Probe() {
  const { choice, mode, choose } = useTheme()
  return (
    <>
      <output>{`${choice} ${mode}`}</output>
      <button type="button" onClick={() => choose('dark')}>
        dark
      </button>
      <button type="button" onClick={() => choose('system')}>
        system
      </button>
    </>
  )
}

function renderProbe() {
  return render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  )
}

const root = document.documentElement

test('the page gets the colours of the theme', () => {
  stubSystemTheme('light')
  renderProbe()
  const style = getComputedStyle(root)
  expect(style.getPropertyValue('--rb-text')).toBe(reimbearTheme.colors.light.text)
  expect(style.getPropertyValue('--rb-radius')).toBe('18px')
  expect(document.querySelector('style')).toBeNull()
})

test('the theme is written once, however many times it is applied', () => {
  stubSystemTheme('light')
  const before = document.adoptedStyleSheets.length
  renderProbe().unmount()
  renderProbe()
  expect(document.adoptedStyleSheets.length - before).toBeLessThanOrEqual(1)
})

test('a first visit is light, also on a device set to dark', () => {
  stubSystemTheme('dark')
  renderProbe()
  expect(root).toHaveAttribute('data-theme', 'light')
  expect(screen.getByRole('status')).toHaveTextContent('light light')
})

test('a choice is applied to the root element and remembered', async () => {
  stubSystemTheme('light')
  const user = userEvent.setup()
  const { unmount } = renderProbe()

  await user.click(screen.getByRole('button', { name: 'dark' }))
  expect(screen.getByRole('status')).toHaveTextContent('dark dark')
  expect(root).toHaveAttribute('data-theme', 'dark')

  unmount()
  root.removeAttribute('data-theme')
  renderProbe()
  expect(screen.getByRole('status')).toHaveTextContent('dark dark')
  expect(root).toHaveAttribute('data-theme', 'dark')
})

test('following the device is a choice that is remembered', async () => {
  const setSystem = stubSystemTheme('dark')
  const { unmount } = renderProbe()
  await userEvent.click(screen.getByRole('button', { name: 'system' }))
  expect(root).toHaveAttribute('data-theme', 'system')
  expect(localStorage.getItem('reimbear.theme')).toBe('system')
  expect(screen.getByRole('status')).toHaveTextContent('system dark')
  act(() => setSystem('light'))
  expect(screen.getByRole('status')).toHaveTextContent('system light')

  unmount()
  renderProbe()
  expect(screen.getByRole('status')).toHaveTextContent('system light')
})

test('a remembered value that is not a choice is ignored', () => {
  stubSystemTheme('dark')
  localStorage.setItem('reimbear.theme', 'sepia')
  renderProbe()
  expect(screen.getByRole('status')).toHaveTextContent('light light')
  expect(root).toHaveAttribute('data-theme', 'light')
})

test('the theme still applies when the browser refuses its storage', async () => {
  stubSystemTheme('light')
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
  const user = userEvent.setup()
  renderProbe()

  await user.click(screen.getByRole('button', { name: 'dark' }))
  expect(root).toHaveAttribute('data-theme', 'dark')
  vi.restoreAllMocks()
})
