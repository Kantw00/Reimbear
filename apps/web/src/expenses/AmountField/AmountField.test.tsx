import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { CompanyCountry } from '../../i18n/locale.ts'
import { AmountField } from './AmountField.tsx'

type FormProps = { start?: number | null; currency?: string; error?: string; onChange?: (value: number | null) => void }

/** A form that keeps the amount, and can change it and the currency from outside. */
function Form({ start = null, currency = 'CHF', error, onChange }: FormProps) {
  const [value, setValue] = useState(start)
  return (
    <>
      <AmountField
        label="Total"
        currency={currency}
        value={value}
        error={error}
        onChange={(next) => {
          setValue(next)
          onChange?.(next)
        }}
      />
      <button type="button" onClick={() => setValue(9900)}>
        Take the amount that was read
      </button>
      <button type="button" onClick={() => setValue(null)}>
        Clear
      </button>
    </>
  )
}

const field = () => screen.getByRole('textbox', { name: 'Total' })
/** The amount has a space that does not break after its currency. */
const description = () =>
  (field().getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => (id ? document.getElementById(id)?.textContent : ''))
    .join(' ')
    .replaceAll('\u00a0', ' ')

test.each([
  ['46,50', 4650, 'CHF 46.50'],
  ["1'284.25", 128_425, 'CHF 1,284.25'],
])('%s is understood, and the field shows what it understood', async (typed, amount, shown) => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Form onChange={onChange} />)
  await user.type(field(), typed)
  expect(onChange).toHaveBeenLastCalledWith(amount)
  expect(description()).toContain(shown)
  await user.tab()
  expect(field()).toHaveValue(typed)
  expect(field()).toBeValid()
})

test('abc is no amount: the field says so once the person leaves it, and how to type one', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Form start={100} onChange={onChange} />)
  await user.clear(field())
  await user.type(field(), 'abc')
  expect(onChange).toHaveBeenLastCalledWith(null)
  expect(field()).toBeValid()
  await user.tab()
  expect(field()).toBeInvalid()
  expect(screen.getByRole('alert')).toHaveTextContent('This is not an amount in CHF. Type it like 1284.25.')
  expect(description()).not.toContain('Understood as')

  // The message leaves as soon as what is typed can be read.
  await user.clear(field())
  expect(field()).toBeValid()
  await user.type(field(), '7')
  expect(field()).toBeValid()
})

test('an amount that comes from elsewhere takes the place of what was typed', async () => {
  const user = userEvent.setup()
  render(<Form />)
  await user.type(field(), 'abc')
  await user.click(screen.getByRole('button', { name: 'Take the amount that was read' }))
  expect(field()).toHaveValue('99.00')
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(field()).toHaveValue('')
})

test('what was typed is read again in another currency', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { rerender } = render(<Form currency="JPY" onChange={onChange} />)
  await user.type(field(), '4650')
  expect(onChange).toHaveBeenLastCalledWith(4650)
  rerender(<Form currency="CHF" onChange={onChange} />)
  expect(onChange).toHaveBeenLastCalledWith(465_000)
  expect(field()).toHaveValue('4650')
  await user.type(field(), '.5')
  await user.tab()
  rerender(<Form currency="JPY" onChange={onChange} />)
  expect(onChange).toHaveBeenLastCalledWith(null)
  expect(field()).toHaveValue('4650.5')
  expect(field()).toBeInvalid()
})

test('a stored amount is written as the language writes it, and is read back the same', async () => {
  await i18n.changeLanguage('de')
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { unmount } = render(<Form start={128_425} currency="EUR" onChange={onChange} />)
  expect(field()).toHaveValue('1284,25')
  await user.type(field(), '{Backspace}5')
  expect(onChange).toHaveBeenLastCalledWith(128_425)
  unmount()
  const { unmount: leave } = render(<Form start={5} currency="KWD" />)
  expect(field()).toHaveValue('0,005')
  leave()
  render(<Form start={1200} currency="JPY" />)
  expect(field()).toHaveValue('1200')
})

test('it has the keys of a number, and the error of the form comes first', async () => {
  const { container } = render(<Form error="The lines do not add up." />)
  expect(field()).toHaveAttribute('inputmode', 'decimal')
  expect(screen.getByRole('alert')).toHaveTextContent('The lines do not add up.')
  expect(await axeViolations(container)).toEqual([])
})

const answer = (name: RegExp) => screen.getByRole('button', { name })
const question = () => screen.queryByRole('group', { name: 'Which amount do you mean?' })

test.each([
  ['1,284', /^KWD\s1\.284$/, 1_284, '1.284'],
  ['1,284', /^KWD\s1,284\.000$/, 1_284_000, '1284.000'],
  ['12.500', /^KWD\s12,500\.000$/, 12_500_000, '12500.000'],
  // K is the sign of the kwacha, and a thousand too.
  ['12k', /^ZMW\s12\.00$/, 1_200, '12.00'],
  ['12k', /^ZMW\s12,000\.00$/, 1_200_000, '12000.00'],
])('%s is asked about, and %s is taken only once it is chosen', async (typed, choice, amount, written) => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const currency = typed.endsWith('k') ? 'ZMW' : 'KWD'
  const { container } = render(<Form currency={currency} onChange={onChange} />)
  await user.type(field(), typed)
  expect(onChange).toHaveBeenLastCalledWith(null)
  expect(question()).toBeInTheDocument()
  // It is announced, because its place was there before.
  expect(question()?.parentElement).toHaveAttribute('aria-live', 'polite')
  expect(description()).not.toContain('Understood as')
  expect(await axeViolations(container)).toEqual([])

  await user.click(answer(choice))
  expect(onChange).toHaveBeenLastCalledWith(amount)
  expect(question()).not.toBeInTheDocument()
  expect(field()).toHaveValue(written)
  expect(field()).toHaveFocus()
  await user.tab()
  expect(field()).toBeValid()
})

test('the question is answered with the keyboard alone', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Form currency="KWD" onChange={onChange} />)
  await user.type(field(), '1,284')
  await user.tab()
  expect(answer(/^KWD\s1\.284$/)).toHaveFocus()
  // Going to the answers is not leaving the field.
  expect(field()).toBeValid()
  await user.tab()
  await user.keyboard('{Enter}')
  expect(onChange).toHaveBeenLastCalledWith(1_284_000)
  expect(field()).toHaveFocus()
})

test('whoever goes on without an answer is told, and the form is not given an amount', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Form start={500} currency="KWD" onChange={onChange} />)
  await user.clear(field())
  await user.type(field(), '1,284')
  await user.tab()
  await user.tab()
  await user.tab()
  expect(screen.getByRole('alert')).toHaveTextContent('“1,284” can be read as two amounts.')
  expect(field()).toBeInvalid()
  expect(question()).toBeInTheDocument()
  expect(onChange).toHaveBeenLastCalledWith(null)
})

test('the question comes before what the form says of an empty field', async () => {
  const user = userEvent.setup()
  render(<Form currency="KWD" error="Enter an amount." />)
  await user.type(field(), '1,284')
  expect(screen.getByRole('alert')).toHaveTextContent('“1,284” can be read as two amounts.')
})

test('nothing is asked about an amount that the app wrote itself', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { rerender } = render(<Form start={1_284} currency="KWD" onChange={onChange} />)
  expect(field()).toHaveValue('1.284')
  expect(question()).not.toBeInTheDocument()
  expect(description()).toContain('KWD 1.284')
  await user.click(field())
  await user.tab()
  expect(onChange).not.toHaveBeenCalled()

  // Its meaning stays when the currency changes: 1.284 is no amount in euros, and not 1284 of them.
  rerender(<Form start={1_284} currency="EUR" onChange={onChange} />)
  expect(onChange).toHaveBeenLastCalledWith(null)
  rerender(<Form start={1_284} currency="TND" onChange={onChange} />)
  expect(onChange).toHaveBeenLastCalledWith(1_284)
})

test('a text that was clear is asked about once the currency has three decimals', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const { rerender } = render(<Form currency="EUR" onChange={onChange} />)
  await user.type(field(), '1,284')
  expect(onChange).toHaveBeenLastCalledWith(128_400)
  rerender(<Form currency="KWD" onChange={onChange} />)
  expect(onChange).toHaveBeenLastCalledWith(null)
  expect(question()).toBeInTheDocument()
})

test('an amount below zero is refused in words of its own', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Form currency="EUR" onChange={onChange} />)
  await user.type(field(), '-46.50')
  await user.tab()
  expect(onChange).not.toHaveBeenCalledWith(expect.any(Number))
  expect(screen.getByRole('alert')).toHaveTextContent('An amount cannot be below zero here.')
})

test('a company in India can group its digits as people do there, in any currency', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <CompanyCountry value="IN">
      <Form currency="USD" onChange={onChange} />
    </CompanyCountry>,
  )
  await user.type(field(), '1,23,456.00')
  expect(onChange).toHaveBeenLastCalledWith(12_345_600)
})
