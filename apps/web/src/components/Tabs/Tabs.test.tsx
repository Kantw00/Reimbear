import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Tabs } from './Tabs.tsx'

const tabs = [
  { id: 'general', label: 'General', content: <p>Company name and address</p> },
  { id: 'security', label: 'Security', content: <p>Second factor and sessions</p> },
  { id: 'sso', label: 'Single sign-on', content: <p>SAML and OpenID Connect</p> },
]

test('the first tab is selected and shows its panel', () => {
  render(<Tabs label="Company settings" tabs={tabs} />)
  expect(screen.getByRole('tablist', { name: 'Company settings' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tab', { name: 'Security' })).toHaveAttribute('aria-selected', 'false')
  expect(screen.getByRole('tabpanel', { name: 'General' })).toHaveTextContent('Company name and address')
  expect(screen.queryByText('Second factor and sessions')).not.toBeInTheDocument()
})

test('a press on a tab shows its panel', async () => {
  const onSelect = vi.fn()
  const user = userEvent.setup()
  render(<Tabs label="Company settings" tabs={tabs} onSelect={onSelect} />)

  await user.click(screen.getByRole('tab', { name: 'Security' }))
  expect(screen.getByRole('tab', { name: 'Security' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tabpanel', { name: 'Security' })).toHaveTextContent('Second factor and sessions')
  expect(onSelect).toHaveBeenCalledWith('security')
})

test('the arrow keys move between the tabs, and Home and End go to the ends', async () => {
  const user = userEvent.setup()
  render(<Tabs label="Company settings" tabs={tabs} />)
  await user.tab()
  expect(screen.getByRole('tab', { name: 'General' })).toHaveFocus()

  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('tab', { name: 'Security' })).toHaveFocus()
  expect(screen.getByRole('tabpanel', { name: 'Security' })).toBeInTheDocument()
  await user.keyboard('{ArrowRight}{ArrowRight}')
  expect(screen.getByRole('tab', { name: 'General' })).toHaveFocus()
  await user.keyboard('{ArrowLeft}')
  expect(screen.getByRole('tab', { name: 'Single sign-on' })).toHaveFocus()
  await user.keyboard('{Home}')
  expect(screen.getByRole('tab', { name: 'General' })).toHaveFocus()
  await user.keyboard('{End}')
  expect(screen.getByRole('tab', { name: 'Single sign-on' })).toHaveFocus()
  expect(screen.getByRole('tabpanel', { name: 'Single sign-on' })).toBeInTheDocument()
})

test('the Tab key goes from the selected tab to its panel, not to the other tabs', async () => {
  const user = userEvent.setup()
  render(<Tabs label="Company settings" tabs={tabs} selected="security" />)
  await user.tab()
  expect(screen.getByRole('tab', { name: 'Security' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('tabpanel', { name: 'Security' })).toHaveFocus()
})

test('the tab that is shown can be decided from outside', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<Tabs label="Company settings" tabs={tabs} selected="sso" />)
  expect(screen.getByRole('tab', { name: 'Single sign-on' })).toHaveAttribute('aria-selected', 'true')

  // Without an answer from outside, a press changes nothing.
  await user.click(screen.getByRole('tab', { name: 'General' }))
  expect(screen.getByRole('tab', { name: 'Single sign-on' })).toHaveAttribute('aria-selected', 'true')
  rerender(<Tabs label="Company settings" tabs={tabs} selected="general" />)
  expect(screen.getByRole('tabpanel', { name: 'General' })).toBeInTheDocument()
})

test('tabs pass the accessibility rules', async () => {
  const { container } = render(<Tabs label="Company settings" tabs={tabs} />)
  expect(await axeViolations(container)).toEqual([])
})
