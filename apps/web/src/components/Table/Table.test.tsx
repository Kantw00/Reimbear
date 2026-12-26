import { render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Table } from './Table.tsx'

type Member = { id: string; name: string; role: string; expenses: string }

const members: Member[] = [
  { id: 'm1', name: 'Mia Keller', role: 'Manager', expenses: '912.75' },
  { id: 'm2', name: 'Luc Morel', role: 'Employee', expenses: '371.50' },
]

function Members({ selectedKey }: { selectedKey?: string }) {
  return (
    <Table
      caption="Members"
      rows={members}
      rowKey={(member) => member.id}
      selectedKey={selectedKey}
      columns={[
        { id: 'name', header: 'Name', cell: (member) => member.name, footer: 'Total' },
        { id: 'role', header: 'Role', cell: (member) => member.role },
        { id: 'expenses', header: 'CHF', cell: (member) => member.expenses, align: 'end', footer: '1’284.25' },
      ]}
    />
  )
}

test('a table is named by its caption and has a heading for each column', () => {
  render(<Members />)
  const table = screen.getByRole('table', { name: 'Members' })
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent),
  ).toEqual(['Name', 'Role', 'CHF'])
})

test('each row is named by its first cell', () => {
  render(<Members />)
  expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual([
    'Mia Keller',
    'Luc Morel',
    'Total',
  ])
  const row = screen.getByRole('row', { name: /Luc Morel/ })
  expect(
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['RoleEmployee', 'CHF371.50'])
})

test('each cell carries the name of its column for narrow screens, hidden from screen readers', () => {
  render(<Members />)
  const row = screen.getByRole('row', { name: /Mia Keller/ })
  const [role, expenses] = within(row).getAllByRole('cell')
  // Screen readers get the name of the column from the heading of the table.
  expect(role?.querySelector('[aria-hidden="true"]')).toHaveTextContent('Role')
  expect(expenses?.querySelector('[aria-hidden="true"]')).toHaveTextContent('CHF')
})

test('amounts are set apart so that they can line up on the right', () => {
  render(<Members />)
  const headers = screen.getAllByRole('columnheader')
  expect(headers[2]).toHaveAttribute('data-align', 'end')
  expect(headers[0]).not.toHaveAttribute('data-align')
  const row = screen.getByRole('row', { name: /Luc Morel/ })
  expect(within(row).getAllByRole('cell')[1]).toHaveAttribute('data-align', 'end')
})

test('a footer shows what the columns give for it', () => {
  render(<Members />)
  const footer = screen.getByRole('row', { name: /Total/ })
  expect(
    within(footer)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['', 'CHF1’284.25'])
})

test('a table without totals has no footer', () => {
  render(
    <Table
      caption="Members"
      rows={members}
      rowKey={(member) => member.id}
      columns={[{ id: 'name', header: 'Name', cell: (member) => member.name }]}
    />,
  )
  expect(screen.getAllByRole('row')).toHaveLength(3)
})

test('the selected row is marked for screen readers too', () => {
  render(<Members selectedKey="m2" />)
  expect(screen.getByRole('row', { name: /Luc Morel/ })).toHaveAttribute('aria-current', 'true')
  expect(screen.getByRole('row', { name: /Mia Keller/ })).not.toHaveAttribute('aria-current')
})

test('the caption can be kept for screen readers only', () => {
  render(
    <Table
      caption="Members"
      hideCaption
      rows={members}
      rowKey={(member) => member.id}
      columns={[{ id: 'name', header: 'Name', cell: (member) => member.name }]}
    />,
  )
  expect(screen.getByRole('table', { name: 'Members' })).toBeInTheDocument()
})

test('a table passes the accessibility rules', async () => {
  const { container } = render(<Members selectedKey="m1" />)
  expect(await axeViolations(container)).toEqual([])
})
