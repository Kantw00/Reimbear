import { render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { useCoveredEdge } from './useCoveredEdge.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Cover({ edge, covers = true }: { edge: 'top' | 'bottom' | 'bar'; covers?: boolean }) {
  const cover = useRef<HTMLDivElement>(null)
  useCoveredEdge(edge, cover, covers)
  return <div ref={cover} data-testid="cover" />
}

test('what covers an edge is measured again when its padding alone has changed', () => {
  // Messages get more padding when a bar of the page appears under them. The box of their content stays the same, and a
  // dialog that trusted the measure of before would have a message on its buttons.
  let height = 80
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
  let change = () => {}
  const observe = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(measure: () => void) {
        change = measure
      }
      observe = observe
      disconnect() {}
    },
  )
  render(<Cover edge="bottom" />)
  expect(observe).toHaveBeenCalledExactlyOnceWith(screen.getByTestId('cover'), { box: 'border-box' })
  height = 176
  change()
  expect(document.documentElement.style.getPropertyValue('--rb-covered-bottom')).toBe('176px')
})

test('a bar is marked for as long as it covers the edge, and nothing else is', () => {
  const { rerender } = render(<Cover edge="bar" />)
  expect(screen.getByTestId('cover')).toHaveAttribute('data-edge-bar')
  rerender(<Cover edge="bar" covers={false} />)
  expect(screen.getByTestId('cover')).not.toHaveAttribute('data-edge-bar')
  rerender(<Cover edge="bottom" />)
  expect(screen.getByTestId('cover')).not.toHaveAttribute('data-edge-bar')
})
