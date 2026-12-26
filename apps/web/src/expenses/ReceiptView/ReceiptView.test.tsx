import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { ToastProvider } from '../../components/index.ts'
import { ReceiptView } from './ReceiptView.tsx'

const ID = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const PAGE = { width: 1000, height: 2000 }
const receiptOf = (pages: number, pageCount = pages) => ({
  id: ID,
  name: 'lunch.jpg',
  preview: { state: 'ready' as const, pages: Array.from({ length: pages }, () => PAGE), pageCount },
})
const pending = { id: ID, name: 'lunch.pdf', preview: { state: 'pending' as const, pages: [], pageCount: null } }
const photo = new File(['a photo'], 'lunch.jpg', { type: 'image/jpeg' })

const picture = () => new Response('a picture', { headers: { 'content-type': 'image/webp' } })
/** An answer that begins well, and whose connection breaks before the end. */
function cutShort() {
  const answer = new Response('')
  vi.spyOn(answer, 'blob').mockRejectedValue(new TypeError('The connection was lost'))
  return answer
}
const pageOf = (page: number) => `GET /api/receipts/${ID}/pages/${page}`
const threePages = { [pageOf(1)]: picture, [pageOf(2)]: picture, [pageOf(3)]: picture }

/** The addresses of pictures that were made, and not released yet. */
const open = new Set<string>()
beforeEach(() => {
  open.clear()
  let made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/receipt-${++made}`
    open.add(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void open.delete(url))
})
afterEach(() => vi.restoreAllMocks())

function view(props: ComponentProps<typeof ReceiptView>) {
  const at = (next: typeof props) => (
    <ToastProvider>
      <ReceiptView {...next} />
    </ToastProvider>
  )
  const { rerender, ...rest } = render(at(props))
  return { ...rest, change: (next: typeof props) => rerender(at(next)) }
}

const image = () => screen.findByRole('img', { name: /Receipt lunch/ })
/** Where the receipt lies. The messages of the app have places of their own for screen readers. */
const stage = () => within(screen.getByRole('region', { name: /Receipt lunch/ }))
const button = (name: string) => screen.getByRole('button', { name })

test('the page holds nothing of a receipt but a picture from memory, and releases it', async () => {
  const user = userEvent.setup()
  mockApi(threePages)
  const { container, unmount } = view({ receipt: receiptOf(3) })
  const first = (await image()).getAttribute('src') ?? ''
  expect(first).toMatch(/^blob:/)
  expect([...open]).toEqual([first])
  expect(container.querySelectorAll('iframe, object, embed, video, a')).toHaveLength(0)
  expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([first])

  await user.click(button('Next page'))
  await waitFor(async () => expect(await image()).toHaveAccessibleName('Receipt lunch.jpg, page 2 of 3'))
  expect(open.has(first)).toBe(false)
  expect(open.size).toBe(1)
  unmount()
  expect(open.size).toBe(0)
})

test('a picture that arrives after the person left is never opened', async () => {
  let arrive = (_: Response) => {}
  mockApi({ [pageOf(1)]: () => new Promise((resolve) => (arrive = resolve)) })
  const { unmount } = view({ receipt: receiptOf(1) })
  await waitFor(() => expect(stage().getByRole('status')).toBeInTheDocument())
  unmount()
  await act(async () => arrive(picture()))
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

test('a photo of this device shows at once, then the page that the server made', async () => {
  mockApi(threePages)
  const { change, unmount } = view({ file: photo })
  expect(await image()).toHaveAttribute('src', 'blob:test/receipt-1')
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(photo)

  // While the server prepares it, and when it cannot, the photo stays.
  change({ file: photo, receipt: { ...pending, name: 'lunch.jpg' } })
  expect(await image()).toHaveAttribute('src', 'blob:test/receipt-1')
  change({ file: photo, receipt: receiptOf(1) })
  await waitFor(async () => expect(await image()).toHaveAttribute('src', 'blob:test/receipt-2'))
  unmount()
  expect(open.size).toBe(0)
})

test('a file that the browser cannot draw safely waits for the server', async () => {
  const drawing = new File(['<svg/>'], 'lunch.svg', { type: 'image/svg+xml' })
  const { container } = view({ file: drawing })
  expect(stage().getByRole('status')).toHaveTextContent('The receipt is being prepared.')
  expect(container.querySelector('img')).toBeNull()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

test('a receipt without a picture says why, and can still be downloaded', async () => {
  const { change, container } = view({ receipt: pending })
  expect(stage().getByRole('status')).toHaveTextContent('The receipt is being prepared.')
  change({ receipt: { ...pending, preview: { state: 'failed', pages: [], pageCount: null } } })
  expect(container).toHaveTextContent('Reimbear could not show this receipt.')
  expect(button('Download')).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
})

test.each([
  ['is refused', () => json({ code: 'INTERNAL' }, 500)],
  ['breaks off', cutShort],
])('a page that %s can be asked for again', async (_, failure) => {
  const user = userEvent.setup()
  let up = false
  mockApi({ [pageOf(1)]: () => (up ? picture() : failure()) })
  view({ receipt: receiptOf(1) })
  expect(await stage().findByRole('alert')).toHaveTextContent('Something went wrong.')
  up = true
  await user.click(button('Try again'))
  expect(await image()).toBeInTheDocument()
  expect(stage().queryByRole('alert')).not.toBeInTheDocument()
})

test('a photo that the browser cannot open waits for the server', async () => {
  view({ file: photo })
  fireEvent.error(await image())
  expect(stage().getByRole('status')).toHaveTextContent('The receipt is being prepared.')
})

test('the buttons turn the pages, bring them closer and turn them round', async () => {
  const user = userEvent.setup()
  mockApi(threePages)
  const { container } = view({ receipt: receiptOf(3) })
  await image()
  expect(container).toHaveTextContent('Page 1 of 3')
  expect(button('Previous page')).toHaveAttribute('aria-disabled', 'true')
  await user.click(button('Previous page'))
  expect(container).toHaveTextContent('Page 1 of 3')
  await user.click(button('Next page'))
  await user.click(button('Next page'))
  expect(container).toHaveTextContent('Page 3 of 3')
  expect(button('Next page')).toHaveAttribute('aria-disabled', 'true')
  // The button keeps the focus at the end.
  expect(button('Next page')).toHaveFocus()

  const paper = (await image()).parentElement
  expect(paper).toHaveStyle({ width: '100%', aspectRatio: '1000 / 2000' })
  await user.click(button('Zoom in'))
  expect(paper).toHaveStyle({ width: '150%' })
  await user.click(button('Rotate'))
  // On its side, the page is wide: the frame takes the shape that is seen.
  expect(paper).toHaveStyle({ aspectRatio: '2000 / 1000' })
  expect(await image()).toHaveStyle({ transform: 'translate(-50%, -50%) rotate(90deg)' })
  await user.click(button('Zoom out'))
  expect(paper).toHaveStyle({ width: '100%' })
  expect(button('Zoom out')).toHaveAttribute('aria-disabled', 'true')
})

test('the keyboard does the same', async () => {
  const user = userEvent.setup()
  mockApi(threePages)
  const { container } = view({ receipt: receiptOf(3) })
  await image()
  await user.tab()
  expect(screen.getByRole('region', { name: 'Receipt lunch.jpg' })).toHaveFocus()
  await user.keyboard('{ArrowRight}')
  expect(container).toHaveTextContent('Page 2 of 3')
  await user.keyboard('{ArrowLeft}')
  expect(container).toHaveTextContent('Page 1 of 3')
  const paper = (await image()).parentElement
  await user.keyboard('++')
  expect(paper).toHaveStyle({ width: '200%' })
  // Closer, the arrows move over the page.
  await user.keyboard('{ArrowRight}')
  expect(container).toHaveTextContent('Page 1 of 3')
  await user.keyboard('-')
  expect(paper).toHaveStyle({ width: '150%' })
  await user.keyboard('r')
  expect(await image()).toHaveStyle({ transform: 'translate(-50%, -50%) rotate(90deg)' })
  await user.keyboard('0')
  expect(paper).toHaveStyle({ width: '100%' })
  // The shortcuts of the browser stay its own.
  await user.keyboard('{Control>}+{/Control}')
  expect(paper).toHaveStyle({ width: '100%' })
})

test('another receipt starts afresh', async () => {
  const user = userEvent.setup()
  const other = { ...receiptOf(1), id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02' }
  mockApi({ ...threePages, [`GET /api/receipts/${other.id}/pages/1`]: picture })
  const { change } = view({ receipt: receiptOf(3) })
  await image()
  await user.click(button('Next page'))
  await user.click(button('Zoom in'))
  change({ receipt: other })
  expect((await image()).parentElement).toHaveStyle({ width: '100%' })
  expect(await image()).toHaveAccessibleName('Receipt lunch.jpg')
  expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
})

test('a long document says which pages are missing here', async () => {
  mockApi(threePages)
  const { container } = view({ receipt: receiptOf(3, 50) })
  await image()
  expect(container).toHaveTextContent('Page 1 of 3')
  expect(container).toHaveTextContent('Only the first 3 of 50 pages are shown. Download the file to see them all.')
  expect(await axeViolations(container)).toEqual([])
})

test('the original is downloaded under its name, and a refusal is said', async () => {
  const user = userEvent.setup()
  let up = true
  mockApi({
    [pageOf(1)]: picture,
    [`GET /api/receipts/${ID}/original`]: () => (up ? new Response('a photo') : json({ code: 'NOT_FOUND' }, 404)),
  })
  const saved: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
  view({ receipt: receiptOf(1) })
  await image()
  await user.click(button('Download'))
  await waitFor(() => expect(saved).toEqual(['lunch.jpg']))
  up = false
  await user.click(button('Download'))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('This no longer exists'),
  )
  expect(saved).toHaveLength(1)
})

test('a download that breaks off is said, and can be tried again', async () => {
  const user = userEvent.setup()
  mockApi({ [pageOf(1)]: picture, [`GET /api/receipts/${ID}/original`]: cutShort })
  view({ receipt: receiptOf(1) })
  await image()
  await user.click(button('Download'))
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('Something went wrong'),
  )
  expect(button('Download')).not.toHaveAttribute('aria-disabled')
})
