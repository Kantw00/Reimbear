import type { Role } from '@reimbear/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, idOf, placeOf, signInTo } from '../configure/fakeCompany.ts'
import type { HotelPlace } from './policyTypes.ts'

// The pages that the sheet of the policy leads to: the hotels, a pasted list, the official list, and the teams.

const FOUND = { country: 'PT', countryName: 'Portugal', city: 'Lisbon', cityId: 2267057, region: null, night: null }
const cities = (...places: object[]) => ({
  'GET /api/places': () => json({ currency: 'CHF', elsewhere: null, places }),
})

async function open(path: string, title: string, roles: Role[], company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, { ...cities(), ...answers })
  const app = renderApp(path)
  await screen.findByRole('heading', { level: 1, name: title })
  return { user, ...app, ...signedIn }
}
const hotels = async (roles: Role[] = ['admin'], company = acme(), answers = {}) => {
  const opened = await open('/settings/rules/hotels', 'Hotels by place', roles, company, answers)
  await screen.findByRole('heading', { name: 'Everywhere else' })
  return opened
}
const textOf = (element: Element) => element.textContent?.replaceAll('\u00a0', ' ')
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => textOf(row))
const dialog = () => within(screen.getByRole('dialog'))
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

test('the hotels are listed by country, each beside the amount for everywhere else', async () => {
  const { user } = await hotels()
  expect(screen.getByText('CHF 180')).toBeInTheDocument()
  expect(rows()).toEqual([
    'Whole countryPortugalCHF 20 lessCHF 160ChangeRemove',
    'ZurichSwitzerlandCHF 40 moreCHF 220ChangeRemove',
    'New YorkUnited StatesCHF 140 moreCHF 320ChangeRemove',
  ])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.type(screen.getByLabelText('Find a place'), 'zur')
  await waitFor(() => expect(rows()).toHaveLength(1))
  await user.type(screen.getByLabelText('Find a place'), 'x')
  expect(await screen.findByText(/“zurx” is not in the list/)).toHaveTextContent('or else CHF 180 a night')
  await user.click(screen.getByRole('button', { name: 'Clear the search' }))
  await waitFor(() => expect(rows()).toHaveLength(3))
})

test('the cities are asked for in the language of the page', async () => {
  const company = acme()
  const asked: string[] = []
  await hotels(['admin'], company, {
    'GET /api/policy/places': (_: unknown, request: Request) => {
      asked.push(new URL(request.url).search)
      return json({ currency: 'CHF', places: company.places })
    },
  })
  expect(new Set(asked)).toEqual(new Set(['?language=en']))
})

test('a city is added from the list of cities, which knows its country', async () => {
  const { user, sent } = await hotels(['admin'], acme(), cities(FOUND))
  await user.click(screen.getByRole('button', { name: 'Add a place' }))
  await user.click(dialog().getByRole('button', { name: 'Add the place' }))
  const field = dialog().getByRole('combobox', { name: 'City' })
  expect(field).toHaveAccessibleDescription('Enter the name of the city.')
  await user.type(field, 'lissabon')
  await user.click(await dialog().findByRole('option', { name: /Lisbon/ }))
  expect(field).toHaveValue('Lisbon')
  expect(dialog().getByText('Portugal')).toBeInTheDocument()
  expect(dialog().queryByLabelText('Country')).not.toBeInTheDocument()
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '165')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Add the place' }))
  await isClosed()
  expect(sent()).toEqual([
    {
      key: 'POST /api/policy/places',
      body: { id: expect.any(String), country: 'PT', city: 'Lisbon', cityId: 2267057, amount: 16_500 },
    },
  ])
  expect(rows()[0]).toContain('Whole country')
  expect(rows()[1]).toContain('LisbonPortugal')
})

test('a town that no list has is added as it was typed, with its country, and so is a whole country', async () => {
  const { user, sent } = await hotels()
  await user.type(screen.getByLabelText('Find a place'), 'Gstaad-Dorf')
  await user.click(await screen.findByRole('button', { name: 'Add Gstaad-Dorf' }))
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '300')
  await user.click(dialog().getByRole('button', { name: 'Add the place' }))
  expect(dialog().getByLabelText('Country')).toHaveAccessibleDescription(/Choose the country\./)
  await user.selectOptions(dialog().getByLabelText('Country'), 'Switzerland')
  await user.click(dialog().getByRole('button', { name: 'Add the place' }))
  await isClosed()
  expect(sent()[0]?.body).toMatchObject({ country: 'CH', city: 'Gstaad-Dorf', cityId: null, amount: 30_000 })

  await user.click(screen.getByRole('button', { name: 'Add a place' }))
  await user.click(dialog().getByRole('radio', { name: 'A whole country' }))
  await user.selectOptions(dialog().getByLabelText('Country'), 'Japan')
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '200')
  await user.click(dialog().getByRole('button', { name: 'Add the place' }))
  await isClosed()
  expect(sent()[1]?.body).toMatchObject({ country: 'JP', city: null, cityId: null, amount: 20_000 })
})

test('an amount that somebody else changed meanwhile is not overwritten, and both are said', async () => {
  const company = acme()
  let isFirst = true
  const { user, sent } = await hotels(['admin'], company, {
    [`PATCH /api/policy/places/${idOf(51)}`]: (body: { amount: number }) => {
      const zurich = company.places.find(({ id }) => id === idOf(51)) as HotelPlace
      const amount = isFirst ? 23_000 : body.amount
      Object.assign(zurich, { amount })
      if (!isFirst) return json(zurich)
      isFirst = false
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Change: Zurich' }))
  const amount = dialog().getByLabelText('A night, up to (CHF)')
  await user.clear(amount)
  await user.type(amount, '240')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  expect(await dialog().findByText(/^Someone else changed this meanwhile/)).toHaveTextContent(
    /It is now: CHF.230\. You chose: CHF.240\./,
  )
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  await isClosed()
  expect(sent().map(({ body }) => body)).toEqual([
    { amount: 24_000, expectedAmount: 22_000 },
    { amount: 24_000, expectedAmount: 23_000 },
  ])
})

test('the amount for everywhere else is entered where there is none, and changed where there is', async () => {
  const company = acme()
  company.places = []
  const { user, sent } = await hotels(['admin'], company)
  expect(screen.getByText('No city and no country has an amount of its own yet.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Enter an amount: Everywhere else' }))
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '180')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  await isClosed()
  expect(sent()[0]).toMatchObject({ key: 'POST /api/policy/places', body: { country: null, amount: 18_000 } })
  expect(screen.getByRole('button', { name: 'Change: Everywhere else' })).toBeInTheDocument()
})

test('the cities of a region are changed and removed together', async () => {
  const company = acme()
  const region = 'paris-region' as const
  const suburbs = ['Créteil', 'Meaux'].map((city, index) =>
    placeOf(60 + index, { country: 'FR', city, cityId: 900 + index, amount: 14_800, region }),
  )
  company.places.push(...suburbs)
  const { user, sent } = await hotels(['admin'], company, {
    'PUT /api/policy/places': () => json({ added: 0, changed: 2, unchanged: 0 }),
    'POST /api/policy/places/remove': () => json({ removed: 2 }),
  })
  expect(rows()[0]).toBe('Cities around Paris2 citiesFranceCHF 32 lessCHF 148ChangeRemove')
  await user.click(screen.getByRole('button', { name: 'Change: Cities around Paris' }))
  await user.clear(dialog().getByLabelText('A night, up to (CHF)'))
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '170')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  await isClosed()
  const sentCity = (place: HotelPlace, amount: number) => ({
    ...{ country: place.country, city: place.city, cityId: place.cityId, amount },
  })
  expect(sent()[0]).toEqual({
    key: 'PUT /api/policy/places',
    body: {
      mode: 'replace',
      places: suburbs.map((place) => ({ ...sentCity(place, 17_000), expectedAmount: 14_800 })),
    },
  })
  await user.click(screen.getByRole('button', { name: 'Remove: Cities around Paris' }))
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Remove the place' }))
  await isClosed()
  expect(sent()[1]).toEqual({
    key: 'POST /api/policy/places/remove',
    body: { places: suburbs.map(({ id, amount }) => ({ id, expectedAmount: amount })) },
  })
})

test('a city of a region that somebody else changed meanwhile keeps its amount, and is named', async () => {
  const company = acme()
  const region = 'canary-islands' as const
  const islands = ['Adeje', 'Arona', 'Teguise', 'Mogán'].map((city, index) =>
    placeOf(60 + index, { country: 'ES', city, cityId: 900 + index, amount: 9_600, region }),
  )
  company.places = islands
  let isFirst = true
  const { user, sent } = await hotels(['admin'], company, {
    'PUT /api/policy/places': () => {
      if (!isFirst) return json({ added: 0, changed: 1, unchanged: 0 })
      isFirst = false
      // One has another amount, and another one is gone.
      company.places = islands.slice(0, 3).map((place, index) => (index === 0 ? { ...place, amount: 33_300 } : place))
      return json({ code: 'CHANGED_MEANWHILE', what: ['Adeje', 'Mogán'] }, 409)
    },
  })
  await user.click(screen.getByRole('button', { name: 'Change: Cities on the Canary Islands' }))
  await user.clear(dialog().getByLabelText('A night, up to (CHF)'))
  await user.type(dialog().getByLabelText('A night, up to (CHF)'), '200')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  const said = await dialog().findByText(/^Someone else changed some of these cities meanwhile/)
  expect(textOf(said)).toContain('Adeje (CHF 333) and Mogán (removed)')
  expect(dialog().getByLabelText('A night, up to (CHF)')).toHaveValue('200')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  await isClosed()
  const body = sent()[1]?.body as { places: HotelPlace[] }
  expect(body.places).toMatchObject(
    ['Arona', 'Teguise'].map((city) => ({ city, amount: 20_000, expectedAmount: 9_600 })),
  )
})

test('a list of 2,000 places shows its first lines, and the search finds the others', { timeout: 30_000 }, async () => {
  const company = acme()
  company.places = Array.from({ length: 2_000 }, (_, index) =>
    placeOf(1_000 + index, { country: 'FR', city: `Town ${String(index).padStart(4, '0')}`, cityId: index + 1 }),
  )
  const { user } = await hotels(['admin'], company)
  expect(rows()).toHaveLength(100)
  await user.click(screen.getByRole('button', { name: 'Show 100 more of 2,000' }))
  expect(rows()).toHaveLength(200)
  await user.type(screen.getByLabelText('Find a place'), '1999')
  await waitFor(() => expect(rows()).toHaveLength(1))
})

test('an accountant reads the hotels, and cannot change them', async () => {
  await hotels(['accountant'])
  expect(rows()[1]).toBe('ZurichSwitzerlandCHF 40 moreCHF 220')
  const main = within(screen.getByRole('main'))
  expect(main.queryByRole('button', { name: /Add|Change|Remove|Paste|Official/ })).not.toBeInTheDocument()
})

// ---------------------------------------------------------------------------------------------------------------------
// A list from a spreadsheet
// ---------------------------------------------------------------------------------------------------------------------

const readLine = (country: string | null, city: string | null, more = {}) => ({
  ...{ problem: country === null ? 'country' : null, country, city, cityId: city === null ? null : 7, current: null },
  ...more,
})

test('a pasted list is shown as it was understood, corrected, and then added', async () => {
  const answerTo = ({ city, country }: { city: string; country: string }) =>
    ({
      Zurich: readLine('CH', 'Zurich', { current: 22_000 }),
      Genf: readLine('CH', 'Geneva', { current: 20_000 }),
      Gstaad: readLine('CH', 'Gstaad', { cityId: null }),
      Vienna: readLine('AT', 'Vienna'),
      Madrid: country === 'ES' ? readLine('ES', 'Madrid') : readLine(null, 'Madrid'),
    })[city]
  const { user, sent, location } = await open('/settings/rules/hotels/paste', 'Paste a list', ['admin'], acme(), {
    'POST /api/policy/places/read': (body: { lines: { city: string; country: string }[] }) =>
      json({ lines: body.lines.map(answerTo) }),
    'PUT /api/policy/places': () => json({ added: 3, changed: 1, unchanged: 0 }),
  })
  const list = await screen.findByLabelText('Your list')
  expect(screen.getByRole('button', { name: 'Nothing to change' })).toBeDisabled()
  await user.click(list)
  await user.paste(
    ['Zurich\tCH\t220', 'Genf\tCH\t230', 'Gstaad\tCH\t300', 'Vienna\tAustria\tca. 200', 'Madrid\tSpanje\t160'].join(
      '\n',
    ),
  )
  expect(await screen.findByRole('heading', { name: '3 lines understood, 2 not' })).toBeInTheDocument()
  expect(screen.getByText('1 new, 1 with another amount, 1 as they are now')).toBeInTheDocument()
  expect(screen.getByText('not in our list, kept as you typed it')).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  expect(screen.getByText('Line 4: “ca. 200” is not an amount.')).toBeInTheDocument()
  await user.type(screen.getByLabelText('Amount for Vienna, in CHF'), '200')
  await user.click(screen.getAllByRole('button', { name: 'Correct' })[0] as HTMLElement)
  expect(await screen.findByRole('heading', { name: '4 lines understood, 1 not' })).toBeInTheDocument()
  expect(screen.getByText('Line 5: “Spanje” is not a country that we know.')).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Country of Madrid'), 'Spain')
  await user.click(screen.getByRole('button', { name: 'Correct' }))
  expect(await screen.findByRole('heading', { name: '5 lines understood' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add 3, change 1' }))
  await waitFor(() => expect(location()).toBe('/settings/rules/hotels'))
  const body = sent().at(-1)?.body as { mode: string; places: (HotelPlace & { expectedAmount: number | null })[] }
  expect(body.mode).toBe('replace')
  // What the person saw there goes with each, or else nobody could say that it is not so any more.
  expect(body.places.map(({ city, cityId, amount, expectedAmount }) => [city, cityId, amount, expectedAmount])).toEqual(
    [
      ...[
        ['Geneva', 7, 23_000, 20_000],
        ['Gstaad', null, 30_000, null],
        ['Vienna', 7, 20_000, null],
        ['Madrid', 7, 16_000, null],
      ],
    ],
  )
})

const paste = async (text: string, answers = {}, company = acme()) => {
  const opened = await open('/settings/rules/hotels/paste', 'Paste a list', ['admin'], company, {
    'POST /api/policy/places/read': (body: { lines: { city: string; country: string }[] }) =>
      json({ lines: body.lines.map(({ city, country }) => readLine(country === '' ? null : 'CH', city)) }),
    ...answers,
  })
  await opened.user.click(await screen.findByLabelText('Your list'))
  await opened.user.paste(text)
  return opened
}
const pastedLines = () =>
  within(screen.getByRole('region', { name: /understood|None/ }))
    .getAllByRole('listitem')
    .map(textOf)

test('a pasted place that somebody else entered meanwhile is not overwritten, and the list is read again', async () => {
  let now: number | null = null
  const { user, sent, location } = await paste('Bern\tSwitzerland\t180', {
    'POST /api/policy/places/read': () => json({ lines: [readLine('CH', 'Bern', { current: now })] }),
    'PUT /api/policy/places': () => {
      if (now !== null) return json({ added: 0, changed: 1, unchanged: 0 })
      now = 24_000
      return json({ code: 'CHANGED_MEANWHILE', what: ['Bern'] }, 409)
    },
  })
  await user.click(await screen.findByRole('button', { name: 'Add 1 place' }))
  expect(await screen.findByText(/^Nothing is saved yet\. Someone else changed this meanwhile: Bern\./)).toBeVisible()
  expect(location()).toBe('/settings/rules/hotels/paste')
  const change = await screen.findByRole('button', { name: 'Change 1 place' })
  expect(pastedLines()).toEqual(['1Bern SwitzerlandCHF 180changedCHF 240'])
  await user.click(change)
  await waitFor(() => expect(location()).toBe('/settings/rules/hotels'))
  expect(
    sent().flatMap(({ key, body }) => (key.startsWith('PUT') ? (body as { places: object[] }).places : [])),
  ).toEqual(
    [null, 24_000].map((expectedAmount) => ({
      ...{ country: 'CH', city: 'Bern', cityId: 7, amount: 18_000, expectedAmount },
    })),
  )
})

test('every line of a list that is left out is said, also the first one', async () => {
  const { unmount } = await paste('Zurich\tSwitzerland\ton request\nBern\tSwitzerland\t180\n\t\t90\nBasel\t210')
  expect(await screen.findByRole('heading', { name: '1 line understood, 3 not' })).toBeInTheDocument()
  expect(screen.getByText('Line 1: “on request” is not an amount.')).toBeInTheDocument()
  expect(screen.getByText('Line 4 has no amount.')).toBeInTheDocument()
  expect(screen.getByText('Line 3 has no country.')).toBeInTheDocument()
  unmount()
  await paste('Ort\tLand\tBetrag\nBern\tSwitzerland\t180')
  expect(await screen.findByRole('heading', { name: '1 line understood' })).toBeInTheDocument()
  expect(pastedLines()).toEqual(['1Ort, Land, Betrag names of the columns, left out', '2Bern SwitzerlandCHF 180new'])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('an amount in another currency is not taken, and what is not read is said', async () => {
  const text = ['Hotels 2026', 'City\tCountry\tFrom\tCurrency\tTo', 'Vienna\tAustria\t150\tEUR\t210']
  const { user } = await paste([...text, 'Bern\tSwitzerland\t170\tCHF\t200'].join('\n'))
  expect(await screen.findByRole('heading', { name: '1 line understood, 1 not' })).toBeInTheDocument()
  expect(screen.getByText('This column is not read: To.')).toBeInTheDocument()
  expect(screen.getByText('Line 3: “150 EUR” is an amount in another currency. Enter it in CHF.')).toBeInTheDocument()
  expect(pastedLines()).toEqual([
    '1Hotels 2026 title, left out',
    '2City, Country, From, Currency, To names of the columns, left out',
    '3Vienna Austria150left out',
    '4Bern SwitzerlandCHF 170new',
  ])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.type(screen.getByLabelText('Amount for Vienna, in CHF'), '140.50')
  await user.click(screen.getByRole('button', { name: 'Correct' }))
  const title = await screen.findByRole('heading', { name: '2 lines understood' })
  expect(title).toHaveFocus()
  expect(pastedLines()).toContain('3Vienna SwitzerlandCHF 140.50new')
})

test('in dinars, one answer says what the amounts of a pasted list mean, and a new list is asked about again', async () => {
  const company = acme()
  Object.assign(company.settings, { currency: 'KWD', country: 'KW' })
  const text = ['Dubai\tAE\t45.500', 'London\tGB\t60.250', 'Paris\tFR\tabout 50'].join('\n')
  const { user } = await paste(text, {}, company)
  expect(await screen.findByText('Line 1: “45.500” can be read as two amounts.')).toBeInTheDocument()
  expect(screen.getByText(/^Your answer counts for every amount in the list/)).toBeInTheDocument()
  // The second one goes with the first. Nothing else is counted as not understood.
  expect(screen.getAllByRole('group', { name: 'Which amount do you mean?' })).toHaveLength(1)
  expect(screen.queryByText(/more line/)).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: /^KWD\s45\.500$/ }))
  expect(await screen.findByRole('heading', { name: '2 lines understood, 1 not' })).toHaveFocus()
  // A field of the page asks by itself, and what it writes has one meaning.
  await user.type(screen.getByLabelText('Amount for Paris, in KWD'), '1,284')
  expect(screen.getByRole('button', { name: 'Correct' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: /^KWD\s1,284\.000$/ }))
  await user.click(screen.getByRole('button', { name: 'Correct' }))
  await screen.findByRole('heading', { name: '3 lines understood' })
  expect(pastedLines().map((line) => line?.replace(/.*KWD/, 'KWD'))).toEqual([
    'KWD 45.500new',
    'KWD 60.250new',
    'KWD 1,284new',
  ])
  await user.tripleClick(screen.getByLabelText('Your list'))
  await user.paste('Dubai\tAE\t45.500')
  expect(await screen.findByText(/can be read as two amounts/)).toBeInTheDocument()
})

// ---------------------------------------------------------------------------------------------------------------------
// The official list
// ---------------------------------------------------------------------------------------------------------------------

const SOURCE = {
  ...{ publisher: 'Bundesministerium der Finanzen', title: 'Reisekosten', reference: null },
  ...{ date: '2025-12-05', validFrom: '2026-01-01', url: 'https://tax.example/nights' },
}
const official = (rate = '0.93') => ({
  ...{ source: SOURCE, currency: 'CHF', rate: { rate, day: '2027-01-04', source: 'ecb' } },
  nights: [
    {
      country: 'FR',
      city: null,
      cityId: null,
      region: null,
      euros: 11_500,
      amount: 10_700,
      current: null,
      isCovered: false,
    },
    {
      ...{ country: 'FR', city: 'Paris', cityId: 2988507, region: null, euros: 15_900, amount: 14_800 },
      ...{ current: 21_000, isCovered: true },
    },
    {
      ...{ country: 'FR', city: 'Meaux', cityId: 9, region: 'paris-region', euros: 15_900, amount: 14_800 },
      ...{ current: null, isCovered: false },
    },
  ],
})

test('the official list says what it is, and is taken over with a click that can be undone', async () => {
  const company = acme()
  const path = '/settings/rules/hotels/official'
  const { user, sent, location } = await open(path, 'Take over the official list', ['admin'], company, {
    'GET /api/policy/official-nights': () => json(official()),
    'POST /api/policy/official-nights': () => {
      company.places.push(placeOf(70, { country: 'FR', amount: 10_700 }))
      // Somebody else added one while this person read what the list is.
      company.places.push(placeOf(71, { country: 'CH', city: 'Davos', amount: 25_000 }))
      return json({ added: 1, changed: 0, unchanged: 2, taken: [{ id: idOf(70), before: null, amount: 10_700 }] })
    },
    'POST /api/policy/official-nights/undo': () => {
      company.places = company.places.filter(({ id }) => id !== idOf(70))
      return json({ undone: 1, left: 0 })
    },
  })
  expect(await screen.findByText(/It is a tax allowance of another country/)).toHaveTextContent(
    /For Paris the list has CHF.148\. Your policy says CHF.210\./,
  )
  expect(screen.getByRole('link', { name: /^German Finance Ministry, letter of 5 December 2025/ })).toHaveAttribute(
    ...(['href', 'https://tax.example/nights'] as const),
  )
  expect(screen.getByText('1 countries and 1 cities')).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: /^Only where Acme has no amount yet/ })).toBeChecked()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  expect(sent()).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Take over the list' }))
  expect(await screen.findByText('The official list is taken over')).toBeInTheDocument()
  expect(screen.getByText(/^1 place was added\. Look at/)).toBeInTheDocument()
  expect(location()).toBe('/settings/rules/hotels')
  expect(sent()[0]?.body).toEqual({ mode: 'add', language: 'en', rate: '0.93' })
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  expect(await screen.findByText('The list is as it was before.', { selector: 'p' })).toBeInTheDocument()
  // Only what the list did is undone, and what anybody did besides stays.
  expect(sent()[1]).toEqual({
    key: 'POST /api/policy/official-nights/undo',
    body: { places: [{ id: idOf(70), before: null, amount: 10_700 }] },
  })
  expect(rows().join()).toContain('Davos')
  expect(screen.queryByText('The official list is taken over')).not.toBeInTheDocument()
})

test('what somebody changed since stays when the official list is undone, and is counted', async () => {
  const company = acme()
  const taken = [
    { id: idOf(70), before: null, amount: 10_700 },
    { id: idOf(53), before: 32_000, amount: 21_200 },
  ]
  const { user, sent } = await open(
    '/settings/rules/hotels/official',
    'Take over the official list',
    ['admin'],
    company,
    {
      'GET /api/policy/official-nights': () => json(official()),
      'POST /api/policy/official-nights': () => json({ added: 1, changed: 1, unchanged: 1, taken }),
      'POST /api/policy/official-nights/undo': () => json({ undone: 1, left: 1 }),
    },
  )
  await user.click(await screen.findByRole('button', { name: 'Take over the list' }))
  // The message counts what the list did, and not what the page finds now.
  expect(await screen.findByText(/^1 place was added\. 1 place has another amount\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  expect(
    await screen.findByText('Undone. 1 place stays as it is, because someone changed it meanwhile.', { selector: 'p' }),
  ).toBeInTheDocument()
  expect(sent()[1]?.body).toEqual({ places: taken })
  expect(screen.getByRole('heading', { name: 'Everywhere else' })).toHaveFocus()
})

test('the offer to undo the official list ends with the page', async () => {
  const taken = [{ id: idOf(53), before: 32_000, amount: 21_200 }]
  const { user, router } = await open(
    '/settings/rules/hotels/official',
    'Take over the official list',
    ['admin'],
    acme(),
    {
      'GET /api/policy/official-nights': () => json(official()),
      'POST /api/policy/official-nights': () => json({ added: 0, changed: 1, unchanged: 2, taken }),
    },
  )
  await user.click(await screen.findByRole('button', { name: 'Take over the list' }))
  await screen.findByRole('button', { name: 'Undo' })
  // Nothing of it is left in the address, which outlives the page and a reload.
  await waitFor(() => expect(router.state.location.state).toBeNull())
  expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Policy and rules', current: false }))
  await screen.findByRole('heading', { name: 'Policy and rules', level: 1 })
  await act(() => router.navigate(-1))
  await screen.findByRole('heading', { name: 'Hotels by place', level: 1 })
  await screen.findByRole('heading', { name: 'Everywhere else' })
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('the official list is not taken over at another rate than the one that was seen', async () => {
  let rate = '0.93'
  const path = '/settings/rules/hotels/official'
  const { user, sent } = await open(path, 'Take over the official list', ['admin'], acme(), {
    'GET /api/policy/official-nights': () => json(official(rate)),
    'POST /api/policy/official-nights': () => {
      rate = '0.94'
      return json({ code: 'CHANGED_MEANWHILE' }, 409)
    },
  })
  await user.click(await screen.findByRole('radio', { name: /^All of it/ }))
  await user.click(screen.getByRole('button', { name: 'Take over the list' }))
  expect(await screen.findByText(/^The exchange rate has changed meanwhile/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Take over the list' }))
  await waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent().map(({ body }) => body)).toEqual([
    { mode: 'replace', language: 'en', rate: '0.93' },
    { mode: 'replace', language: 'en', rate: '0.94' },
  ])
})

test('without an exchange rate, the page says so and how to go on', async () => {
  await open('/settings/rules/hotels/official', 'Take over the official list', ['admin'], acme(), {
    'GET /api/policy/official-nights': () => json({ code: 'RATE_UNKNOWN' }, 404),
  })
  expect(
    await screen.findByText(/There is no official exchange rate from the euro to your currency today/),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Take over the list' })).not.toBeInTheDocument()
})

// ---------------------------------------------------------------------------------------------------------------------
// What a team has
// ---------------------------------------------------------------------------------------------------------------------

async function teams(roles: Role[] = ['admin'], company = acme(), answers = {}) {
  const opened = await open('/settings/rules/teams', 'Exceptions for a team', roles, company, answers)
  await screen.findByText(/^Everything else is as for everybody|^No team has|^There is no team/)
  return opened
}

test('what differs for a team stands beside what counts for everybody', async () => {
  await teams()
  const table = within(screen.getByRole('table', { name: 'What differs for Management' }))
  const [, night, flight] = table.getAllByRole('row').map(textOf)
  expect(night).toContain('Hotel in New York')
  expect(night).toMatch(/For everybody\s?CHF 320a night.*For Management\s?CHF 380a night/)
  expect(flight).toMatch(/Flight above 3,500 km.*premium economy.*business/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('the exceptions and the sheet are asked for in the language of the page', async () => {
  const company = acme()
  const asked: string[] = []
  const answers = {
    'GET /api/policy': (_: unknown, request: Request) => {
      asked.push(new URL(request.url).search)
      return json(company.policy)
    },
  }
  const { unmount } = await teams(['admin'], company, answers)
  expect(new Set(asked)).toEqual(new Set(['?language=en']))
  unmount()
  asked.length = 0
  await open('/settings/rules', 'Policy and rules', ['admin'], company, answers)
  await waitFor(() => expect(new Set(asked)).toEqual(new Set(['?language=en'])))
})

test('an exception is added for a team, its rule and its amount', async () => {
  const { user, sent } = await teams(['admin'], acme(), {
    'POST /api/policy/exceptions': () => json({ id: idOf(80) }, 201),
  })
  await user.click(screen.getByRole('button', { name: 'Add an exception' }))
  await user.click(dialog().getByRole('button', { name: 'Add the exception' }))
  const rule = dialog().getByLabelText('Rule')
  expect(rule).toHaveAccessibleDescription('Choose the rule.')
  // One answer for each rule.
  expect(dialog().queryByRole('option', { name: 'Hotel in New York' })).not.toBeInTheDocument()
  await user.selectOptions(rule, 'Dinner')
  expect(dialog().getByText(/^up to CHF.45 a person$/)).toBeInTheDocument()
  const amount = dialog().getByLabelText('Dinner for Management, up to (CHF)')
  await user.type(amount, '45')
  expect(amount).toHaveAccessibleDescription(/This is what counts for everybody already/)
  await user.clear(amount)
  await user.type(amount, '60')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog().getByRole('button', { name: 'Add the exception' }))
  await isClosed()

  await user.click(screen.getByRole('button', { name: 'Add an exception' }))
  await user.selectOptions(dialog().getByLabelText('Team'), 'Sales')
  await user.selectOptions(dialog().getByLabelText('Rule'), 'Hotel in New York')
  await user.type(dialog().getByLabelText('Hotel in New York for Sales, up to (CHF)'), '350')
  await user.click(dialog().getByRole('button', { name: 'Add the exception' }))
  await isClosed()
  const id = expect.any(String)
  expect(sent().map(({ body }) => body)).toEqual([
    { id, teamId: idOf(41), subject: 'dinner', amount: 6_000 },
    {
      ...{ id, teamId: idOf(44), subject: 'night', amount: 35_000 },
      ...{ country: 'US', city: 'New York', cityId: 5128581 },
    },
  ])
})

test('in dinars, the dialogs for a place and for a team ask which of two amounts is meant', async () => {
  const company = acme()
  Object.assign(company.settings, { currency: 'KWD', country: 'KW' })
  Object.assign(company.policy, { currency: 'KWD' })
  const question = () => dialog().queryByRole('group', { name: 'Which amount do you mean?' })
  const { user, sent, unmount } = await hotels(['admin'], company)
  await user.click(screen.getByRole('button', { name: 'Change: Zurich' }))
  const night = dialog().getByRole('textbox')
  await user.clear(night)
  await user.type(night, '45.500')
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  expect(night).toHaveAccessibleDescription(/“45\.500” can be read as two amounts/)
  expect(sent()).toEqual([])
  await user.click(dialog().getByRole('button', { name: /^KWD\s45\.500$/ }))
  await user.click(dialog().getByRole('button', { name: 'Save the amount' }))
  await isClosed()
  expect(sent()[0]?.body).toMatchObject({ amount: 45_500 })
  unmount()

  const ofTeam = await teams(['admin'], company, { 'POST /api/policy/exceptions': () => json({ id: idOf(80) }, 201) })
  await ofTeam.user.click(screen.getByRole('button', { name: 'Add an exception' }))
  await ofTeam.user.selectOptions(dialog().getByLabelText('Rule'), 'Dinner')
  await ofTeam.user.type(dialog().getByRole('textbox'), '9.500')
  expect(question()).toBeInTheDocument()
  await ofTeam.user.click(dialog().getByRole('button', { name: 'Add the exception' }))
  expect(ofTeam.sent()).toEqual([])
  await ofTeam.user.click(dialog().getByRole('button', { name: /^KWD\s9\.500$/ }))
  await ofTeam.user.click(dialog().getByRole('button', { name: 'Add the exception' }))
  await isClosed()
  expect(ofTeam.sent()[0]?.body).toMatchObject({ subject: 'dinner', amount: 9_500 })
})

test('an exception is changed and removed, if it is still the one that was seen', async () => {
  const flight = `/api/policy/exceptions/${idOf(43)}`
  const { user, sent } = await teams(['admin'], acme(), {
    [`PATCH ${flight}`]: () => json({ id: idOf(43) }),
    [`DELETE /api/policy/exceptions/${idOf(42)}`]: (_: unknown, request: Request) => {
      expect(new URL(request.url).search).toBe('?expectedAmount=38000')
      return new Response(null, { status: 204 })
    },
  })
  await user.click(screen.getByRole('button', { name: /^Change: Flight above/ }))
  await user.selectOptions(dialog().getByLabelText('Class for Management'), 'first')
  await user.click(dialog().getByRole('button', { name: 'Save the exception' }))
  await isClosed()
  expect(sent()).toEqual([{ key: `PATCH ${flight}`, body: { travelClass: 'first', expectedClass: 'business' } }])
  await user.click(screen.getByRole('button', { name: 'Remove: Hotel in New York' }))
  expect(
    await screen.findByText('Hotel in New York is for Management as for everybody again.', { selector: 'p' }),
  ).toBeInTheDocument()
})

test('a rule that is off is off for the team too, and is not offered', async () => {
  const company = acme()
  Object.assign(company.policy.rules, { hotels: { level: null } })
  const { user } = await teams(['admin'], company)
  expect(screen.getByText('This rule is off, for the team too.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add an exception' }))
  await user.selectOptions(dialog().getByLabelText('Team'), 'Sales')
  expect(dialog().queryByRole('option', { name: /^Hotel/ })).not.toBeInTheDocument()
})

test('an accountant reads what the teams have, and a company without a team is led to them', async () => {
  const { unmount } = await teams(['accountant'])
  expect(screen.getByText('Hotel in New York')).toBeInTheDocument()
  expect(within(screen.getByRole('main')).queryByRole('button')).not.toBeInTheDocument()
  unmount()
  const company = acme()
  company.policy.teams = []
  await teams(['admin'], company)
  expect(screen.getByRole('link', { name: 'Open the teams' })).toHaveAttribute('href', '/settings/people')
})
