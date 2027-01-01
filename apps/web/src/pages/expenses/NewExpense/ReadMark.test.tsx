import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../../test/axe.ts'
import type { Reading, ReadingFields } from '../../../expenses/reading/useReading.ts'
import { blankForm, type Form } from './form.ts'
import type { PolicyFacts } from './policyUse.ts'
import { ReadMark } from './ReadMark.tsx'
import { useReadFields } from './useReadFields.ts'

const sure = <T,>(value: T) => ({ value, certain: true })
const nothing = { value: null, certain: false }
const READ: ReadingFields = {
  ...{ merchant: nothing, merchantLatin: null, country: nothing, date: nothing, datePrinted: null, total: nothing },
  ...{ currency: nothing, taxes: nothing, tip: nothing, kind: sure('hotel' as const), language: 'de' },
  ...{
    categoryId: 'hotels',
    facts: { nights: { value: 3, certain: false }, city: sure({ name: 'Zurich', id: 2657896 }) },
  },
}
const context = {
  ...{ home: 'CH', companyCurrency: 'CHF', locale: 'en-GB' as const, latestDay: '2027-01-01', today: '2027-01-01' },
  ...{
    standardRate: 810,
    asksWho: new Set<string>(),
    person: 'Ada',
    facts: { meal: [], hotel: ['city', 'nights'], journey: [] } satisfies PolicyFacts,
  },
  categories: [{ id: 'hotels', archived: false, kind: 'hotel' }],
}

/** The reading of a receipt that arrives in this form. */
function read(start: Partial<Form>, isInTime = true) {
  const reading: Reading = { state: 'done', reason: null, fields: READ, isLate: false, isInTime }
  return renderHook(() => {
    const [form, setForm] = useState<Form>({ ...blankForm('CH', 'CHF'), receiptId: 'a receipt', ...start })
    const draft = {
      ...{ form, expense: null },
      change: (patch: (now: Form) => Partial<Form>) => setForm((now) => ({ ...now, ...patch(now) })),
    }
    return { form, fields: useReadFields({ draft, reading, context }) }
  }).result
}

test('a fact that was hard to read waits until it is confirmed', async () => {
  const result = read({})
  expect(result.current.form).toMatchObject({ nights: 3, city: 'Zurich', cityId: 2657896 })
  expect(result.current.fields.doubted).toEqual(['nights'])
  const { container, rerender } = render(<ReadMark name="nights" reading={result.current.fields} value="3" />)
  expect(screen.getByText('This was hard to read. Compare it with the receipt.')).toBeInTheDocument()
  expect(await axeViolations(container)).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Confirm the number of nights' }))
  expect(result.current.fields.doubted).toEqual([])
  expect(result.current.form.confirmed).toEqual(['nights'])
  rerender(<ReadMark name="nights" reading={result.current.fields} value="3" />)
  expect(screen.getByText('Confirmed by you')).toBeInTheDocument()
})

test('to correct a fact settles its doubt, and to empty it does too', () => {
  for (const nights of [2, null]) {
    const result = read({})
    act(() => result.current.fields.edit('nights', () => ({ nights })))
    expect(result.current.fields.doubted).toEqual([])
    expect(result.current.form.confirmed).toEqual(['nights'])
  }
  const result = read({})
  act(() => result.current.fields.edit('nights', () => ({ nights: 2 })))
  render(<ReadMark name="nights" reading={result.current.fields} value="3" />)
  expect(screen.getByText(/^Changed by hand/)).toHaveTextContent('Changed by hand. On the receipt: 3')
})

test('a doubtful fact that is not in the form asks for nothing until it is used', async () => {
  const result = read({ categoryId: 'hotels' }, false)
  expect(result.current.form.nights).toBeNull()
  expect(result.current.fields.doubted).toEqual([])
  render(<ReadMark name="nights" reading={result.current.fields} value="3" />)
  await userEvent.click(screen.getByRole('button', { name: 'Use it' }))
  // Only now does the page say that it was hard to read.
  expect(result.current.form).toMatchObject({ nights: 3, confirmed: [] })
  expect(result.current.fields.doubted).toEqual(['nights'])
})

test('a fact that was read too late is offered under its field', async () => {
  const result = read({ categoryId: 'hotels' }, false)
  expect(result.current.form.city).toBe('')
  const { container, rerender } = render(<ReadMark name="city" reading={result.current.fields} value="Zurich" />)
  await userEvent.click(screen.getByRole('button', { name: 'Use it' }))
  expect(result.current.form).toMatchObject({ city: 'Zurich', cityId: 2657896, nights: null })
  rerender(<ReadMark name="city" reading={result.current.fields} value="Zurich" />)
  expect(container).toBeEmptyDOMElement()
})

test('what was typed where nothing was read says so', () => {
  const result = read({ departsOn: '2027-02-15' })
  render(<ReadMark name="departsOn" reading={result.current.fields} value={null} />)
  expect(screen.getByText('Typed by hand. It was not read on the receipt.')).toBeInTheDocument()
})
