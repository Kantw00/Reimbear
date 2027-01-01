import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { reimbearTheme } from '@reimbear/theme'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { applyTheme, paintScreen } from '../src/theme/themeStyleSheet.ts'
import { stubSystemTheme } from './system-theme.ts'

// What a phone reads when somebody puts Reimbear on their home screen, and what it paints before the app is there.

const root = join(import.meta.dirname, '..')
const open = (path: string) => readFile(join(root, 'public', path))
const { light, dark } = reimbearTheme.colors

const page = new DOMParser().parseFromString(await readFile(join(root, 'index.html'), 'utf8'), 'text/html')
const manifest = JSON.parse((await open('manifest.webmanifest')).toString())

/** The width and the height that a PNG file says it has. */
const sizeOf = (png: Buffer) => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`

test('the page names the manifest, the icon for iOS and the name, and reaches the edges of the screen', () => {
  expect(page.querySelector('link[rel=manifest]')?.getAttribute('href')).toBe('/manifest.webmanifest')
  expect(page.querySelector('link[rel=apple-touch-icon]')?.getAttribute('href')).toBe('/icons/apple-touch-icon-180.png')
  expect(page.querySelector('meta[name=apple-mobile-web-app-title]')?.getAttribute('content')).toBe('Reimbear')
  expect(page.querySelector('meta[name=viewport]')?.getAttribute('content')).toContain('viewport-fit=cover')
  expect(page.querySelector('meta[name=theme-color]')?.getAttribute('content')).toBe(light.background)
})

test('the manifest opens the app in a window of its own, in the colours of Reimbear', () => {
  expect(manifest).toMatchObject({ name: 'Reimbear', short_name: 'Reimbear', start_url: '/', display: 'standalone' })
  expect(manifest.theme_color).toBe(light.background)
  // The screen that Android shows while the app starts has the ground of the icon on it.
  expect(manifest.background_color).toBe(dark.primary)
})

test('each icon is there, in the size that is promised, and is the one of the brand', async () => {
  const icons: { src: string; sizes: string; purpose: string }[] = manifest.icons
  expect(icons.map(({ sizes, purpose }) => `${purpose} ${sizes}`)).toEqual([
    'any 192x192',
    'any 512x512',
    'maskable 512x512',
  ])
  for (const { src, sizes } of [...icons, { src: '/icons/apple-touch-icon-180.png', sizes: '180x180' }]) {
    const icon = await open(src)
    expect(sizeOf(icon), src).toBe(sizes)
    const brand = await readFile(join(root, '../../brand/logo/png', src.replace('/icons/', '')))
    expect(icon.equals(brand), src).toBe(true)
  }
})

const html = document.documentElement
const themeColour = () => document.querySelector('meta[name=theme-color]')?.getAttribute('content')

/** Runs the script of the page that comes before the app. */
async function paintFirst(choice: string | null, device: 'light' | 'dark') {
  stubSystemTheme(device)
  if (choice !== null) localStorage.setItem('reimbear.theme', choice)
  new Function((await open('first-paint.js')).toString())()
}

beforeEach(() => {
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = light.background
  document.head.append(meta)
})
afterEach(() => {
  document.querySelector('meta[name=theme-color]')?.remove()
  html.removeAttribute('style')
  vi.unstubAllGlobals()
})

test.each([
  ['dark', 'light'],
  ['system', 'dark'],
] as const)('whoever chose %s on a %s device never sees a white screen', async (choice, device) => {
  await paintFirst(choice, device)
  const ground = document.createElement('p')
  ground.style.backgroundColor = dark.background
  expect(html.style.backgroundColor).toBe(ground.style.backgroundColor)
  expect(themeColour()).toBe(dark.background)
})

test.each([
  [null, 'dark'],
  ['light', 'dark'],
  ['system', 'light'],
] as const)('with the choice %s on a %s device, the page starts light', async (choice, device) => {
  await paintFirst(choice, device)
  expect(html.style.backgroundColor).toBe('')
  expect(themeColour()).toBe(light.background)
})

test('the theme takes over from the first ground, so that a switch to light leaves nothing dark behind', async () => {
  await paintFirst('dark', 'light')
  applyTheme(reimbearTheme)
  paintScreen(light.background)
  expect(html.style.backgroundColor).toBe('')
  expect(themeColour()).toBe(light.background)
})
