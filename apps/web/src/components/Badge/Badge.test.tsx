import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { ApproveIcon } from '../../icons/index.ts'
import { Badge } from './Badge.tsx'

test('a badge is a word, with an icon where one is given', () => {
  render(
    <>
      <Badge>Invited</Badge>
      <Badge tone="success" icon={<ApproveIcon />}>
        Active
      </Badge>
    </>,
  )
  expect(screen.getByText('Invited').querySelector('svg')).toBeNull()
  expect(screen.getByText('Active').querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
})

test('other attributes reach the badge', () => {
  render(
    <Badge tone="danger" className="extra" id="status">
      Refused
    </Badge>,
  )
  expect(screen.getByText('Refused')).toHaveClass('extra')
  expect(screen.getByText('Refused')).toHaveAttribute('id', 'status')
})

test('every tone of badge passes the accessibility rules', async () => {
  const { container } = render(
    <>
      <Badge>Invited</Badge>
      <Badge tone="accent">Reviewing</Badge>
      <Badge tone="success">Ready</Badge>
      <Badge tone="warning">To check</Badge>
      <Badge tone="danger">Missing receipt</Badge>
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
