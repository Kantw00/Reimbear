import { reimbearTheme } from '@reimbear/theme'
import { render, screen } from '@testing-library/react'
import { encode } from 'uqr'
import { expect, test } from 'vitest'
import { QrCode } from './QrCode.tsx'

const VALUE = 'otpauth://totp/Reimbear:ada%40acme.test?secret=JBSWY3DPEHPK3PXP&issuer=Reimbear'

/** The dark modules of a drawing, as `x,y`. */
function darkModules(picture: HTMLElement): string[] {
  const path = picture.querySelector('path')?.getAttribute('d') ?? ''
  return [...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(([, x, y]) => `${x},${y}`)
}

test('the picture is named, and holds the modules of the value inside a quiet zone of four', () => {
  render(<QrCode value={VALUE} label="QR code to scan" />)
  const picture = screen.getByRole('img', { name: 'QR code to scan' })
  const { data } = encode(VALUE, { border: 0 })
  expect(data.length).toBeGreaterThanOrEqual(21)
  expect(picture).toHaveAttribute('viewBox', `0 0 ${data.length + 8} ${data.length + 8}`)
  const expected = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`${x + 4},${y + 4}`] : [])))
  expect(darkModules(picture)).toEqual(expected)
  // The corner of the first of the three squares that a scanner looks for.
  expect(darkModules(picture)).toContain('4,4')
})

test('the shortest value still draws 21 by 21 modules', () => {
  render(<QrCode value="A" label="Short" />)
  expect(screen.getByRole('img', { name: 'Short' })).toHaveAttribute('viewBox', '0 0 29 29')
})

test.each(['light', 'dark'])('in %s mode it is dark on light, as scanners expect', (mode) => {
  document.documentElement.setAttribute('data-theme', mode)
  render(<QrCode value={VALUE} label="QR code" />)
  const picture = screen.getByRole('img')
  expect(picture.querySelector('rect')).toHaveAttribute('fill', reimbearTheme.colors.light.background)
  expect(picture.querySelector('path')).toHaveAttribute('fill', reimbearTheme.colors.light.text)
})
