import { act, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { applyLanguage, i18n, LANGUAGES, type Language } from '../../i18n/index.ts'
import { CompanyDistanceUnit } from '../../i18n/locale.ts'
import refusals from '../../i18n/locales/en/refusals.json' with { type: 'json' }
import { Findings, FindingsMark } from './Findings.tsx'

const late = { kind: 'max-delay', level: 'warn', explanation: 'I was on parental leave.' } as const
const twice = { kind: 'duplicate', level: 'block' } as const

test('each finding says what is odd, what stops the expense first', async () => {
  const { container } = render(<Findings findings={[late, twice]} />)
  const [first, second] = screen.getAllByRole('listitem')
  expect(first).toHaveTextContent(/^To correct.*Another expense has the same receipt/)
  expect(second).toHaveTextContent(/^To check.*This expense is older than the company allows/)
  expect(second).toHaveTextContent('I was on parental leave.')
  expect(await axeViolations(container)).toEqual([])
})

test('a finding that this version does not know still asks for a look', () => {
  render(<Findings findings={[{ kind: 'toString', level: 'warn' }]} />)
  expect(screen.getByRole('listitem')).toHaveTextContent('Something here is unusual.')
})

test('an explanation is text, whatever it holds', () => {
  const { container } = render(<Findings findings={[{ ...late, explanation: '<img src=x onerror=alert(1)>' }]} />)
  expect(container.querySelector('img')).toBeNull()
  expect(container).toHaveTextContent('<img src=x onerror=alert(1)>')
})

test('where nothing was found, nothing is shown', () => {
  const { container } = render(
    <>
      <Findings findings={[]} />
      <FindingsMark findings={[]} />
    </>,
  )
  expect(container).toBeEmptyDOMElement()
})

test('on the line of a list, a mark says how much there is to look at', async () => {
  const { container, rerender } = render(<FindingsMark findings={[late, late]} />)
  expect(container).toHaveTextContent('2 to check')
  rerender(<FindingsMark findings={[late, twice]} />)
  expect(container).toHaveTextContent('1 to correct')
  expect(await axeViolations(container)).toEqual([])
})

const everything = Object.keys(refusals.findings).map((kind) => ({ kind, level: 'warn' }) as const)
const KILOMETRES = /kilom|chilom|\bkm\b/i

test.each(Object.keys(LANGUAGES) as Language[])(
  'a company that counts in miles reads of no kilometre in any finding (%s)',
  async (language) => {
    await act(() => applyLanguage(language))
    render(
      <CompanyDistanceUnit value="mile">
        <Findings findings={everything} />
      </CompanyDistanceUnit>,
    )
    const texts = screen.getAllByRole('listitem').map(({ textContent }) => textContent ?? '')
    expect(texts).toHaveLength(everything.length)
    expect(texts.filter((text) => KILOMETRES.test(text))).toEqual([])
  },
)

test('a company that counts in kilometres reads of them as before', async () => {
  await act(() => applyLanguage('de'))
  render(<Findings findings={[{ kind: 'new-vehicle', level: 'warn' }]} />)
  expect(screen.getByRole('listitem')).toHaveTextContent('seine Kilometer werden ab null gezählt')
})

test.each([
  ['en', 'the rate of the European Central Bank for 24 December 2026', 'the European Commission for December 2026'],
  [
    'de',
    'vom Kurs der Europäischen Zentralbank vom 24. Dezember 2026',
    'der Europäischen Kommission für Dezember 2026',
  ],
  ['fr', 'du cours de la Banque centrale européenne du 24 décembre 2026', 'la Commission européenne (décembre 2026)'],
  ['it', 'dal cambio della Banca centrale europea del 24 dicembre 2026', 'della Commissione europea (dicembre 2026)'],
])('in %s, an amount far from the rate says whose rate that is, and of when', async (language, bank, commission) => {
  await i18n.changeLanguage(language)
  const far = { kind: 'charged-far-from-rate', level: 'warn' } as const
  const { rerender } = render(
    <Findings findings={[{ ...far, detail: { official: { source: 'ecb', day: '2026-12-24' } } }]} />,
  )
  expect(screen.getByRole('listitem')).toHaveTextContent(bank)
  rerender(<Findings findings={[{ ...far, detail: { official: { source: 'ec-monthly', day: '2026-12-01' } } }]} />)
  expect(screen.getByRole('listitem')).toHaveTextContent(commission)
  // What was sent before the server kept it names both sources.
  rerender(<Findings findings={[far]} />)
  expect(screen.getByRole('listitem')).toHaveTextContent(/5\s?%.*(Commission|Kommission)/)
})
