import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { stubSystemTheme } from '../../../test/system-theme.ts'
import { i18n } from '../../i18n/index.ts'
import { ReceiptDrop } from './ReceiptDrop.tsx'

beforeEach(() => void stubSystemTheme('light'))
afterEach(() => void vi.unstubAllGlobals())

const photo = new File(['a photo'], 'lunch.jpg', { type: 'image/jpeg' })
const invoice = new File(['%PDF-'], 'invoice.pdf', { type: 'application/pdf' })
const zone = () => screen.getByRole('region', { name: 'Drop a receipt here' })
const inputs = (container: Element) => [...container.querySelectorAll<HTMLInputElement>('input[type=file]')]

test('a receipt can be dropped', () => {
  const onFiles = vi.fn()
  render(<ReceiptDrop onFiles={onFiles} />)
  const over = createEvent.dragOver(zone(), { dataTransfer: { files: [], types: ['Files'] } })
  fireEvent(zone(), over)
  // Without this the browser would open the file in place of the app.
  expect(over.defaultPrevented).toBe(true)
  fireEvent.drop(zone(), { dataTransfer: { files: [photo] } })
  expect(onFiles).toHaveBeenCalledExactlyOnceWith([photo])
})

test('a receipt can be chosen, and the same one again after a failure', async () => {
  const user = userEvent.setup()
  const onFiles = vi.fn()
  const { container } = render(<ReceiptDrop onFiles={onFiles} />)
  const [file] = inputs(container)
  if (!file) throw new Error('There is no input for a file')
  const opened = vi.spyOn(file, 'click')
  await user.click(screen.getByRole('button', { name: 'Choose a file' }))
  expect(opened).toHaveBeenCalledOnce()
  await user.upload(file, invoice)
  expect(onFiles).toHaveBeenLastCalledWith([invoice])
  expect(file.value).toBe('')
})

test('a receipt can be photographed', async () => {
  const user = userEvent.setup()
  const onFiles = vi.fn()
  const { container } = render(<ReceiptDrop onFiles={onFiles} />)
  const camera = inputs(container)[1]
  if (!camera) throw new Error('There is no input for a photo')
  expect(camera).toHaveAttribute('capture', 'environment')
  const opened = vi.spyOn(camera, 'click')
  await user.click(screen.getByRole('button', { name: 'Take a photo' }))
  expect(opened).toHaveBeenCalledOnce()
  await user.upload(camera, photo)
  expect(onFiles).toHaveBeenLastCalledWith([photo])
})

test('it asks for the four types by name, so that a phone converts its photos', () => {
  const { container } = render(<ReceiptDrop onFiles={() => {}} />)
  const [file, camera] = inputs(container)
  expect(file).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,application/pdf')
  expect(camera).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp')
})

const large = new File(['x'], 'scan.pdf', { type: 'application/pdf' })
Object.defineProperty(large, 'size', { value: 21 * 1024 * 1024 })

test.each([
  ['HEIC', new File(['x'], 'IMG_1.HEIC'), 'Reimbear cannot open photos in the HEIC format.'],
  ['another type', new File(['x'], 'notes.docx', { type: 'application/msword' }), 'cannot open this type of file'],
  ['more than 20 MB', large, 'This file is larger than 20 MB.'],
  ['nothing', new File([], 'empty.pdf', { type: 'application/pdf' }), 'This file is empty.'],
])('a file of %s is refused before it is sent, with what to do', (_, file, message) => {
  const onFiles = vi.fn()
  render(<ReceiptDrop onFiles={onFiles} />)
  fireEvent.drop(zone(), { dataTransfer: { files: [file] } })
  expect(onFiles).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent(file.name)
  expect(screen.getByRole('alert')).toHaveTextContent(message)

  fireEvent.drop(zone(), { dataTransfer: { files: [photo] } })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('several files are taken only where the screen takes several', () => {
  const onFiles = vi.fn()
  const heic = new File(['x'], 'IMG_1.HEIC')
  const { container, rerender } = render(<ReceiptDrop onFiles={onFiles} />)
  expect(inputs(container)[0]).not.toHaveAttribute('multiple')
  fireEvent.drop(zone(), { dataTransfer: { files: [photo, invoice] } })
  expect(onFiles).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent('Add one receipt at a time here.')

  rerender(<ReceiptDrop onFiles={onFiles} multiple />)
  expect(inputs(container)[0]).toHaveAttribute('multiple')
  fireEvent.drop(screen.getByRole('region', { name: 'Drop receipts here' }), {
    dataTransfer: { files: [photo, heic, invoice] },
  })
  // The good ones do not wait for the other.
  expect(onFiles).toHaveBeenCalledExactlyOnceWith([photo, invoice])
  expect(screen.getByRole('alert')).toHaveTextContent('IMG_1.HEIC')
})

test('text that is dropped is nothing', () => {
  const onFiles = vi.fn()
  render(<ReceiptDrop onFiles={onFiles} />)
  fireEvent.drop(zone(), { dataTransfer: { files: [] } })
  expect(onFiles).not.toHaveBeenCalled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

const buttons = () => screen.getAllByRole('button')

test('with a mouse, the file comes first, and the filled button is the one for it', () => {
  render(<ReceiptDrop onFiles={() => {}} />)
  expect(buttons().map((button) => button.textContent)).toEqual(['Choose a file', 'Take a photo'])
  const [choose, photograph] = buttons().map((button) => button.className)
  cleanup()
  stubSystemTheme('light', 'finger')
  render(<ReceiptDrop onFiles={() => {}} />)
  // The two change their places, and their looks with them.
  expect(buttons().map((button) => button.textContent)).toEqual(['Take a photo', 'Choose a file'])
  expect(buttons().map((button) => button.className)).toEqual([choose, photograph])
  expect(choose).not.toBe(photograph)
})

test.each([
  ['en', 'Add a receipt', 'Add receipts', /drop/i],
  ['de', 'Beleg hinzufügen', 'Belege hinzufügen', /ableg/i],
  ['fr', 'Ajouter un justificatif', 'Ajouter des justificatifs', /dépos/i],
  ['it', 'Aggiungere un giustificativo', 'Aggiungere giustificativi', /trascin/i],
])('with a finger, nothing is said of dropping a file (%s)', async (language, one, several, dropping) => {
  await i18n.changeLanguage(language)
  stubSystemTheme('light', 'finger')
  const { container, rerender } = render(<ReceiptDrop onFiles={() => {}} />)
  expect(screen.getByRole('region', { name: one })).toBeInTheDocument()
  expect(container).not.toHaveTextContent(dropping)
  expect(await axeViolations(container)).toEqual([])
  rerender(<ReceiptDrop onFiles={() => {}} multiple />)
  expect(screen.getByRole('region', { name: several })).toBeInTheDocument()
  expect(container).not.toHaveTextContent(dropping)
})

test('it passes the accessibility rules, with and without a refusal', async () => {
  const { container } = render(<ReceiptDrop onFiles={() => {}} />)
  expect(await axeViolations(container)).toEqual([])
  fireEvent.drop(zone(), { dataTransfer: { files: [large] } })
  expect(await axeViolations(container)).toEqual([])
})
