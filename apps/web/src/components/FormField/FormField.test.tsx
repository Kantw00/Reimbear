import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { FormField } from './FormField.tsx'

function field(props: Partial<React.ComponentProps<typeof FormField>> = {}) {
  return (
    <FormField label="Company name" {...props}>
      {(control) => <input type="text" {...control} />}
    </FormField>
  )
}

test('the label names the control', () => {
  render(field())
  expect(screen.getByLabelText('Company name')).toBe(screen.getByRole('textbox'))
  expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-describedby')
  expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
})

test('a hint describes the control', () => {
  render(field({ hint: 'As it appears on your invoices.' }))
  expect(screen.getByRole('textbox')).toHaveAccessibleDescription('As it appears on your invoices.')
})

test('a form error is announced and tied to its input', () => {
  const { rerender } = render(field({ hint: 'As it appears on your invoices.' }))
  // The place for the error is on the page from the start: a screen reader announces what appears in it.
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()

  rerender(field({ hint: 'As it appears on your invoices.', error: 'Enter the name of your company.' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the name of your company.')
  expect(screen.getByRole('textbox')).toBeInvalid()
  expect(screen.getByRole('textbox')).toHaveAccessibleDescription(
    'As it appears on your invoices. Enter the name of your company.',
  )

  rerender(field({ hint: 'As it appears on your invoices.' }))
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  expect(screen.getByRole('textbox')).toBeValid()
})

test('an optional field says so, in the language of the page', async () => {
  const { rerender } = render(field({ optional: true }))
  expect(screen.getByLabelText('Company name (optional)')).toBeInTheDocument()

  await i18n.changeLanguage('fr')
  rerender(field({ label: 'Nom de l’entreprise', optional: true }))
  expect(screen.getByLabelText('Nom de l’entreprise (facultatif)')).toBeInTheDocument()
})

test('a hidden label still names the control', () => {
  render(field({ hideLabel: true }))
  expect(screen.getByRole('textbox', { name: 'Company name' })).toBeInTheDocument()
})

test('two fields never share an identifier', () => {
  render(
    <>
      {field({ hint: 'One', error: 'First error' })}
      {field({ hint: 'Two', error: 'Second error' })}
    </>,
  )
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
  expect(new Set(ids).size).toBe(ids.length)
  const [first, second] = screen.getAllByRole('textbox')
  expect(first).toHaveAccessibleDescription('One First error')
  expect(second).toHaveAccessibleDescription('Two Second error')
})

test('a field passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      {field()}
      {field({ hint: 'As it appears on your invoices.', optional: true })}
      {field({ error: 'Enter the name of your company.' })}
      {field({ hideLabel: true })}
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
