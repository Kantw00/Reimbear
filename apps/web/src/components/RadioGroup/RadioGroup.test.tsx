import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { RadioGroup } from './RadioGroup.tsx'

function Question() {
  const [value, setValue] = useState<'no' | 'yes'>('no')
  const choices = [
    { value: 'no', label: 'No', hint: 'Nothing follows.' },
    { value: 'yes', label: 'Yes' },
  ] as const
  return <RadioGroup label="Is it so?" choices={choices} value={value} onChange={setValue} />
}

test('a question has one answer, each with what follows from it', async () => {
  const { container } = render(<Question />)
  expect(screen.getByRole('group', { name: 'Is it so?' })).toBeInTheDocument()
  const [no, yes] = [screen.getByRole('radio', { name: 'No' }), screen.getByRole('radio', { name: 'Yes' })]
  expect(no).toBeChecked()
  expect(no).toHaveAccessibleDescription('Nothing follows.')
  await userEvent.click(screen.getByText('Yes'))
  expect(yes).toBeChecked()
  expect(no).not.toBeChecked()
  expect(await axeViolations(container)).toEqual([])
})
