import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { ApprovedBear, EmptyBear, ErrorBear, OfflineBear, PrintedBear } from './index.ts'

const scenes = Object.entries({ EmptyBear, ApprovedBear, ErrorBear, OfflineBear })

// The lower edge of the bear, torn like a receipt: five teeth between x = 14 and x = 106, as in the logo.
const TORN_EDGE = 'V109L96.8 98L87.6 109L78.4 98L69.2 109L60 98L50.8 109L41.6 98L32.4 109L23.2 98L14 109Z'

/** The box of the bear inside a scene, from where the scene places it and how much it enlarges it. */
function bearBox(svg: SVGElement) {
  const bear = svg.querySelector('[data-bear]')
  const [, x = '', y = '', scale = ''] =
    /^translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)$/.exec(bear?.getAttribute('transform') ?? '') ?? []
  // The bear is drawn between x = 9.5 and 110.5, y = 11.5 and 109.
  return {
    left: Number(x) + 9.5 * Number(scale),
    right: Number(x) + 110.5 * Number(scale),
    top: Number(y) + 11.5 * Number(scale),
    bottom: Number(y) + 109 * Number(scale),
  }
}

test.each(scenes)('%s is a picture on a 320 by 240 ground of its own', (_name, Scene) => {
  const { container } = render(<Scene />)
  const svg = container.querySelector('svg') as SVGElement
  expect(svg).toHaveAttribute('viewBox', '0 0 320 240')
  const ground = svg.firstElementChild
  expect(ground?.tagName).toBe('rect')
  expect(ground).toHaveAttribute('width', '320')
  expect(ground).toHaveAttribute('height', '240')
})

test.each(scenes)('%s is hidden from screen readers unless it is given a name', (_name, Scene) => {
  const { container, rerender } = render(<Scene />)
  expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  expect(screen.queryByRole('img')).not.toBeInTheDocument()

  rerender(<Scene title="A bear" />)
  expect(screen.getByRole('img', { name: 'A bear' })).toBeInTheDocument()
})

test.each(scenes)('the torn lower edge of the bear is whole and inside the picture in %s', (_name, Scene) => {
  const { container } = render(<Scene />)
  const svg = container.querySelector('svg') as SVGElement
  expect(svg.querySelectorAll(`[data-bear] path[d*="${TORN_EDGE}"]`)).toHaveLength(1)
  const box = bearBox(svg)
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.top).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(320)
  expect(box.bottom).toBeLessThanOrEqual(240)
})

test('the four scenes use the grounds of the guidelines', () => {
  const grounds = scenes.map(([, Scene]) => {
    const { container, unmount } = render(<Scene />)
    const ground = container.querySelector('svg > rect')?.getAttribute('fill')
    unmount()
    return ground
  })
  // Comb, honey, soft red and bark.
  expect(grounds).toEqual(['#FFF1C9', '#FFC53D', '#F4B9AE', '#2A1710'])
})

test('the printed bear keeps its torn edge whole below the slot it comes out of', () => {
  const { container } = render(<PrintedBear tone="honey" />)
  const svg = container.querySelector('svg') as SVGElement
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  expect(svg.querySelectorAll(`path[d*="${TORN_EDGE}"]`)).toHaveLength(1)

  const [, , width = 0, height = 0] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number)
  const slot = svg.querySelector(':scope > rect') as SVGElement
  const bear = svg.querySelector('svg[data-bear]') as SVGElement
  const number = (element: SVGElement, name: string) => Number(element.getAttribute(name))
  expect(number(bear, 'y')).toBeGreaterThanOrEqual(number(slot, 'y') + number(slot, 'height') / 2)
  expect(number(bear, 'y') + number(bear, 'height')).toBeLessThanOrEqual(height)
  expect(number(bear, 'x') + number(bear, 'width')).toBeLessThanOrEqual(width)
})

test('on bark the printed bear is the honey bear, never the bark one', () => {
  const { container, rerender } = render(<PrintedBear tone="honey" />)
  const head = () => container.querySelector(`path[d*="${TORN_EDGE}"]`)?.getAttribute('fill')
  expect(head()).toBe('#2A1710')
  rerender(<PrintedBear tone="bark" />)
  expect(head()).toBe('#FFC53D')
})

test('the bear prints only when it is asked to', () => {
  const { container, rerender } = render(<PrintedBear tone="honey" />)
  expect(container.querySelector('[data-printing]')).not.toBeInTheDocument()
  rerender(<PrintedBear tone="honey" printing />)
  expect(container.querySelector('[data-printing]')).toBeInTheDocument()
})
