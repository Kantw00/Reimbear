import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Findings, FindingsMark } from './Findings.tsx'

const late = { kind: 'max-delay', level: 'warn', explanation: 'I was on parental leave.' } as const
const twice = { kind: 'duplicate', level: 'block' } as const

test('each finding says what is odd, what stops the expense first', async () => {
  const { container } = render(<Findings findings={[late, twice]} />)
  const [first, second] = screen.getAllByRole('listitem')
  expect(first).toHaveTextContent(/^To correct.*Another expense has the same receipt/)
  expect(second).toHaveTextContent(/^To check.*This expense is older than the company allows/)
  expect(second).toHaveTextContent('I was on parental leave.')
  expect(await axeViolations(container)).toEqual([])
})

test('a finding that this version does not know still asks for a look', () => {
  render(<Findings findings={[{ kind: 'toString', level: 'warn' }]} />)
  expect(screen.getByRole('listitem')).toHaveTextContent('Something here is unusual.')
})

test('an explanation is text, whatever it holds', () => {
  const { container } = render(<Findings findings={[{ ...late, explanation: '<img src=x onerror=alert(1)>' }]} />)
  expect(container.querySelector('img')).toBeNull()
  expect(container).toHaveTextContent('<img src=x onerror=alert(1)>')
})

test('where nothing was found, nothing is shown', () => {
  const { container } = render(
    <>
      <Findings findings={[]} />
      <FindingsMark findings={[]} />
    </>,
  )
  expect(container).toBeEmptyDOMElement()
})

test('on the line of a list, a mark says how much there is to look at', async () => {
  const { container, rerender } = render(<FindingsMark findings={[late, late]} />)
  expect(container).toHaveTextContent('2 to check')
  rerender(<FindingsMark findings={[late, twice]} />)
  expect(container).toHaveTextContent('1 to correct')
  expect(await axeViolations(container)).toEqual([])
})
