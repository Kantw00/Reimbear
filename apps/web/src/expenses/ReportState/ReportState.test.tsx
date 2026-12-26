import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { ReportState } from './ReportState.tsx'

test('each state has its word', async () => {
  const states = ['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed'] as const
  const { container } = render(
    <ul>
      {states.map((state) => (
        <li key={state}>
          <ReportState state={state} />
        </li>
      ))}
    </ul>,
  )
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Draft',
    'Sent',
    'Approved',
    'Reviewed',
    'Exported',
    'Reimbursed',
  ])
  expect(await axeViolations(container)).toEqual([])
})
