import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Button } from '../Button/Button.tsx'
import { EmptyState } from './EmptyState.tsx'

test('an empty state has a title, one sentence and one action', () => {
  render(
    <EmptyState title="No members yet" action={<Button>Invite a member</Button>}>
      Invite the people whose expenses you will handle.
    </EmptyState>,
  )
  expect(screen.getByRole('heading', { level: 2, name: 'No members yet' })).toBeInTheDocument()
  expect(screen.getByText('Invite the people whose expenses you will handle.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Invite a member' })).toBeInTheDocument()
})

test('the sleeping bear is shown unless another scene is asked for', () => {
  const { rerender } = render(<EmptyState title="No members yet">Invite them.</EmptyState>)
  expect(screen.getByRole('img', { name: 'Sleeping bear above an empty tray' })).toBeInTheDocument()

  rerender(
    <EmptyState illustration="approved" title="Company created">
      Invite the members.
    </EmptyState>,
  )
  expect(screen.getByRole('img', { name: 'Happy bear with a check mark' })).toBeInTheDocument()
  rerender(
    <EmptyState illustration="error" title="File not sent">
      Choose a smaller one.
    </EmptyState>,
  )
  expect(screen.getByRole('img', { name: 'Worried bear beside a receipt torn in two' })).toBeInTheDocument()
  rerender(
    <EmptyState illustration="offline" title="You are offline">
      Your changes are kept.
    </EmptyState>,
  )
  expect(screen.getByRole('img', { name: 'Bear above an unplugged cable' })).toBeInTheDocument()
})

test('the name of the picture follows the language', async () => {
  await i18n.changeLanguage('de')
  render(<EmptyState title="Noch keine Mitglieder">Laden Sie die ersten ein.</EmptyState>)
  expect(screen.getByRole('img', { name: 'Schlafender Bär über einer leeren Ablage' })).toBeInTheDocument()
})

test('a company can hide the bear: the screen still says everything', () => {
  render(
    <EmptyState illustration={null} title="No members yet" titleLevel={3} action={<Button>Invite a member</Button>}>
      Invite the people whose expenses you will handle.
    </EmptyState>,
  )
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 3, name: 'No members yet' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Invite a member' })).toBeInTheDocument()
})

test('every scene passes the accessibility rules', async () => {
  const { container } = render(
    (['empty', 'approved', 'error', 'offline', null] as const).map((scene) => (
      <EmptyState key={String(scene)} illustration={scene} title={`Scene ${scene}`} action={<Button>Act</Button>}>
        One sentence.
      </EmptyState>
    )),
  )
  expect(await axeViolations(container)).toEqual([])
})
