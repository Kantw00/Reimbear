import { afterEach, expect, test, vi } from 'vitest'
import { saveFile } from './download.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('an answer is saved as a file under its name, and its address is released', async () => {
  vi.useFakeTimers()
  const release = vi.spyOn(URL, 'revokeObjectURL')
  let saved: { href: string; download: string } | undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved = { href: this.href, download: this.download }
  })
  await saveFile(new Response('a;b'), 'export-12.csv')
  expect(saved).toEqual({ href: expect.stringMatching(/^blob:/), download: 'export-12.csv' })
  expect(document.querySelector('a')).toBeNull()

  // Not at once: some browsers read the file a moment after the click.
  expect(release).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(release).toHaveBeenCalledExactlyOnceWith(saved?.href)
})

test('a refusal is never saved as if it were the file', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await expect(saveFile(Response.json({ code: 'FORBIDDEN' }, { status: 403 }), 'export.csv')).rejects.toThrow()
  expect(click).not.toHaveBeenCalled()
})
