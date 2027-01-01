import type { Role } from '@reimbear/core'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { acme, EXAMPLE, idOf, MANAGEMENT, NO_RULES, ownRate, signInTo } from '../configure/fakeCompany.ts'
import type { Exception } from '../PolicySettings/policyTypes.ts'

async function open(roles: Role[], company = acme(), answers = {}) {
  const user = userEvent.setup()
  const signedIn = signInTo(company, roles, answers)
  renderApp('/settings/rules')
  await screen.findByRole('heading', { name: /^Expense policy of Acme|^Tell people/ })
  return { user, ...signedIn }
}
type User = Awaited<ReturnType<typeof open>>['user']

const gap = (label: string) => screen.getByRole('textbox', { name: label })
async function fill(user: User, label: string, text: string) {
  await user.clear(gap(label))
  if (text !== '') await user.type(gap(label), text)
}
/** Opens the levels of a rule by the word at the end of its line, and chooses one. */
async function choose(user: User, rule: string, level: string) {
  const line = screen.getByRole('button', { name: new RegExp(`^${rule}: (Off|Informs|Warns|Blocks)$`) })
  if (line.getAttribute('aria-expanded') === 'false') await user.click(line)
  await user.click(screen.getByRole('radio', { name: level }))
}
const save = (user: User) => user.click(screen.getByRole('button', { name: 'Save the policy' }))
const bar = () => screen.queryByRole('button', { name: 'Save the policy' })
const isSaved = () => waitFor(() => expect(bar()).not.toBeInTheDocument())

test('an administrator writes the policy on one sheet, and nothing counts before it is saved', async () => {
  const company = acme()
  const { user, sent } = await open(['admin'], company)
  expect(screen.getByText('Last changed on 1 December 2026')).toBeInTheDocument()
  expect(screen.getByText('3 places, everywhere else CHF 180')).toBeInTheDocument()
  expect(screen.getByText('Management: 2 exceptions')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See it as an employee' })).toHaveAttribute('href', '/policy')
  expect(screen.getByText(/does not replace an expense regulation/)).toBeInTheDocument()
  expect(bar()).not.toBeInTheDocument()

  await fill(user, 'Everywhere, Dinner, CHF', '50.50')
  await choose(user, 'Long flight', 'Warns')
  expect(screen.getByText('2 changes are not saved yet.')).toBeInTheDocument()
  // What counts until then is struck out.
  expect(screen.getByText('45', { selector: 'del' })).toBeInTheDocument()
  expect(sent()).toEqual([])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  const { rules } = company.policy
  await save(user)
  await isSaved()
  const [everywhere, portugal] = rules.meals.amounts
  expect(sent()).toEqual([
    {
      key: 'PUT /api/policy',
      body: {
        ...{ ...rules, version: 4 },
        meals: { level: 'warn', amounts: [{ ...everywhere, dinner: 5_050 }, portugal] },
        longFlight: { ...rules.longFlight, level: 'warn' },
      },
    },
  ])
  expect(await screen.findByText('Last changed on 4 January 2027')).toBeInTheDocument()
})

test('a rule offers only what it can do', async () => {
  const { user } = await open(['admin'])
  const levelsOf = async (rule: RegExp) => {
    await user.click(screen.getByRole('button', { name: rule }))
    return screen
      .getAllByRole('radio', { name: /^(Off|Informs|Warns|Blocks)$/ })
      .map((radio) => radio.closest('label')?.textContent)
  }
  expect(await levelsOf(/^Meals: /)).toEqual(['Off', 'Informs', 'Warns', 'Blocks'])
  expect(await levelsOf(/^Short flight: /)).toEqual(['Off', 'Informs', 'Warns'])
  expect(screen.getByText(/It never blocks, because the ticket is already bought/)).toBeInTheDocument()
  expect(await levelsOf(/^Train: /)).toEqual(['Off', 'Informs'])
  expect(screen.getByText(/This is only read: Reimbear does not check it/)).toBeInTheDocument()
  expect(await levelsOf(/^Booking a hotel early: /)).toEqual(['Off', 'Informs'])
  await user.click(screen.getByRole('radio', { name: 'Informs' }))
  // A rule that is put on has the number that is usual.
  expect(gap('Days before the first night')).toHaveValue('14')
  // What was said of the rules for every expense is still there.
  await user.click(screen.getByRole('button', { name: /^Missing receipt: / }))
  expect(screen.getByText(/Trips by car never need a receipt/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Probable duplicate: / }))
  expect(screen.getByText(/the same date, amount and merchant/)).toBeInTheDocument()
})

test('what cannot be saved is asked for where it is missing', async () => {
  const { user, sent } = await open(['admin'])
  await fill(user, 'Long flight, days before', '400')
  await fill(user, 'Kilometres from which a flight is long', '20101')
  for (const meal of ['Breakfast', 'Lunch', 'Dinner']) await fill(user, `Portugal, ${meal}, CHF`, '')
  await save(user)
  expect(screen.getByText('Not saved. Correct what is marked, then save again.')).toBeInTheDocument()
  expect(gap('Long flight, days before')).toHaveAccessibleDescription('Enter a whole number of days from 1 to 366.')
  expect(gap('Kilometres from which a flight is long')).toHaveAccessibleDescription(
    'Enter a whole number of kilometres from 1 to 20,100.',
  )
  // A country without any amount would be gone without a word.
  const portugal = gap('Portugal, Breakfast, CHF')
  expect(portugal).toHaveAccessibleDescription('Enter an amount, or remove the country.')
  expect(portugal).toHaveFocus()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  expect(sent()).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Remove: Portugal' }))
  // The button that had the focus is gone with its line.
  expect(screen.getByRole('button', { name: 'Add a country' })).toHaveFocus()
  await fill(user, 'Long flight, days before', '40')
  await fill(user, 'Kilometres from which a flight is long', '4000')
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({
    ...{ longFlight: { days: 40 }, longFlightFromKm: 4_000 },
    meals: { amounts: [{ country: null }] },
  })
})

test('any amount of a line of the meals that is wrong is said under the line', async () => {
  const { user } = await open(['admin'])
  await fill(user, 'Everywhere, Dinner, CHF', 'about 50')
  await fill(user, 'Everywhere, Whole day, CHF', 'x')
  await fill(user, 'Portugal, Lunch, CHF', '-')
  await save(user)
  for (const label of ['Everywhere, Dinner, CHF', 'Everywhere, Whole day, CHF', 'Portugal, Lunch, CHF']) {
    expect(gap(label)).toBeInvalid()
    expect(gap(label)).toHaveAccessibleDescription('Enter an amount, such as 50.')
  }
  expect(gap('Everywhere, Lunch, CHF')).toBeValid()
  // One sentence for each line.
  expect(screen.getAllByText('Enter an amount, such as 50.')).toHaveLength(2)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a country gets a line of its own for meals', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Add a country' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Add a country' }))
  expect(dialog.queryByRole('option', { name: 'Portugal' })).not.toBeInTheDocument()
  await user.selectOptions(dialog.getByLabelText('Country'), 'Japan')
  await user.click(dialog.getByRole('button', { name: 'Add the country' }))
  await user.type(gap('Japan, Whole day, CHF'), '95')
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({
    meals: { amounts: [{}, {}, { country: 'JP', breakfast: null, lunch: null, dinner: null, day: 9_500 }] },
  })
})

test('a limit is for a category and a time, and can go again', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Add a limit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Add a limit' }))
  await user.click(dialog.getByRole('button', { name: 'Add the limit' }))
  expect(dialog.getByLabelText('For which category')).toHaveAccessibleDescription(/Choose what the limit is for/)
  expect(dialog.getByLabelText('Up to, in CHF')).toHaveAccessibleDescription(/Enter an amount/)
  await user.selectOptions(dialog.getByLabelText('For which category'), 'Meals')
  // There is one for each expense already.
  expect(dialog.getByText(/This limit is on the sheet already/)).toBeInTheDocument()
  await user.selectOptions(dialog.getByLabelText('For each'), 'month')
  await user.type(dialog.getByLabelText('Up to, in CHF'), '400')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(dialog.getByRole('button', { name: 'Add the limit' }))
  await user.click(screen.getByRole('button', { name: 'Meals, for each expense: Warns' }))
  await user.click(screen.getByRole('button', { name: 'Remove this limit' }))
  expect(screen.getByRole('button', { name: 'Add a limit' })).toHaveFocus()
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({
    limits: [{ categoryId: idOf(1), unit: 'month', amount: 40_000, level: 'warn' }],
  })
})

test('a limit that teams have another amount for does not go without a word', async () => {
  const company = acme()
  const own = { ...MANAGEMENT.exceptions[0], subject: 'limit' as const, country: null, city: null, cityId: null }
  const limit = { ...own, id: idOf(45), categoryId: idOf(1), unit: 'expense' as const, amount: 9_900 } as Exception
  company.policy.teams = [
    { ...MANAGEMENT, exceptions: [...MANAGEMENT.exceptions, limit] },
    { id: idOf(44), name: 'Sales', exceptions: [{ ...limit, id: idOf(46), unit: 'month' }] },
  ]
  const { user, sent } = await open(['admin'], company)
  await user.click(screen.getByRole('button', { name: 'Meals, for each expense: Warns' }))
  await user.click(screen.getByRole('button', { name: 'Remove this limit' }))
  await save(user)
  const asked = within(screen.getByRole('dialog', { name: 'Is this what you want?' }))
  expect(asked.getByText(/^The limit “Meals, for each expense” goes/)).toHaveTextContent(
    /and so does what these teams have in its place: Management\. It does not come back/,
  )
  await user.click(asked.getByRole('button', { name: 'Go back' }))
  expect(sent()).toEqual([])
  await save(user)
  await user.click(screen.getByRole('button', { name: 'Save all the same' }))
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({ limits: [] })
})

test('the city of the company is chosen in the sentence on long flights', async () => {
  const company = acme()
  const { user, sent } = await open(['admin'], company, {
    'GET /api/places': () =>
      json({
        ...{ currency: 'CHF', elsewhere: null },
        places: [
          { country: 'CH', countryName: 'Switzerland', city: 'Basel', cityId: 2661604, region: null, night: null },
        ],
      }),
  })
  await user.click(screen.getByRole('button', { name: 'City of the company: Geneva' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Where is your company?' }))
  await user.click(dialog.getByRole('button', { name: 'Take this city' }))
  const field = dialog.getByRole('combobox', { name: 'City' })
  expect(field).toHaveAccessibleDescription('Choose a city from the list.')
  await user.type(field, 'bâle')
  const option = await dialog.findByRole('option', { name: /Basel/ })
  expect(option).toHaveTextContent('Switzerland')
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.keyboard('{ArrowDown}{Enter}')
  expect(field).toHaveValue('Basel')
  await user.click(dialog.getByRole('button', { name: 'Take this city' }))
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({ city: { country: 'CH', city: 'Basel', cityId: 2661604 } })
})

test('the words of the company are read on the sheet, and become a field when somebody changes them', async () => {
  const { user, sent } = await open(['admin'])
  await user.click(screen.getByRole('button', { name: 'Change: Never paid back' }))
  await user.type(screen.getByLabelText('Never paid back', { selector: 'textarea' }), '\nParking fines\n')
  await user.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.getByText('Parking fines')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: In your own words' }))
  await user.clear(screen.getByLabelText('In your own words', { selector: 'textarea' }))
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({ neverPaid: ['Fines', 'The minibar', 'Parking fines'], words: null })
})

const sure = () => within(screen.getByRole('dialog', { name: 'Is this what you want?' }))

test('what would stop everybody asks once more, with what will happen', async () => {
  const { user, sent } = await open(['admin'])
  await fill(user, 'Days before an expense is late', '6')
  await choose(user, 'Late expense', 'Blocks')
  await fill(user, 'Meals, for each expense, CHF', '0')
  await choose(user, 'Meals, for each expense', 'Blocks')
  await save(user)
  const text = sure().getByText(/^Nobody can send an expense any more once it is older than 6 days/)
  expect(text).toHaveTextContent(/Nobody can send an expense of the category Meals any more/)
  expect(await axeViolations(screen.getByRole('dialog'))).toEqual([])
  await user.click(sure().getByRole('button', { name: 'Go back' }))
  expect(sent()).toEqual([])
  await save(user)
  await user.click(sure().getByRole('button', { name: 'Save all the same' }))
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({ delay: { days: 6, level: 'block' } })
  // What is there already is not asked about with every other change.
  await choose(user, 'Probable duplicate', 'Warns')
  await save(user)
  await isSaved()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a policy that somebody else saved meanwhile is not overwritten, and nothing typed is lost', async () => {
  const company = acme()
  let isFirst = true
  const { user, sent } = await open(['admin'], company, {
    'PUT /api/policy': (body: { version: number }) => {
      if (isFirst) {
        isFirst = false
        const { policy } = company
        const rules = { ...policy.rules, guests: { level: 'warn' as const, amount: 9_500 }, duplicate: { level: null } }
        company.policy = { ...policy, version: 5, rules }
        return json({ code: 'CHANGED_MEANWHILE' }, 409)
      }
      const { version, ...rules } = body as never as typeof company.policy.rules & { version: number }
      company.policy = { ...company.policy, version: version + 1, rules }
      return json(company.policy)
    },
  })
  await fill(user, 'Meal with guests, CHF for each person', '100')
  await fill(user, 'Short flight, days before', '10')
  await save(user)
  expect(await screen.findByText(/^Someone else changed the policy meanwhile/)).toBeInTheDocument()
  expect(gap('Meal with guests, CHF for each person')).toHaveValue('100')
  expect(screen.getByText('95', { selector: 'del' })).toBeInTheDocument()
  // What this person did not touch follows the other one.
  expect(screen.getByRole('button', { name: 'Probable duplicate: Off' })).toBeInTheDocument()
  await save(user)
  await isSaved()
  expect(sent()).toHaveLength(2)
  expect(sent()[1]?.body).toMatchObject({
    ...{ version: 5, guests: { amount: 10_000 }, shortFlight: { days: 10 }, duplicate: { level: null } },
  })
})

test('what is typed waits while the person looks at the hotels', async () => {
  const { user, sent } = await open(['admin'])
  await fill(user, 'Everywhere, Lunch, CHF', '32')
  await user.click(screen.getByRole('link', { name: /^Hotels by place/ }))
  await screen.findByRole('heading', { name: 'Hotels by place', level: 1 })
  await user.click(screen.getByRole('link', { name: 'Policy and rules', current: false }))
  expect(await screen.findByRole('textbox', { name: 'Everywhere, Lunch, CHF' })).toHaveValue('32')
  expect(screen.getByText('1 change is not saved yet.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Discard' }))
  expect(screen.getByRole('heading', { name: 'Expense policy of Acme' })).toHaveFocus()
  expect(gap('Everywhere, Lunch, CHF')).toHaveValue('30')
  expect(bar()).not.toBeInTheDocument()
  expect(sent()).toEqual([])
})

/** Whether the browser would ask before it closes the page. */
const asksBeforeClosing = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

test('the browser asks before a page is closed that holds something not saved', async () => {
  const { user } = await open(['admin'])
  expect(asksBeforeClosing()).toBe(false)
  await fill(user, 'Everywhere, Dinner, CHF', '52')
  expect(asksBeforeClosing()).toBe(true)
  await save(user)
  await isSaved()
  expect(asksBeforeClosing()).toBe(false)
})

test('a refusal names what it means, and loses nothing', async () => {
  const { user } = await open(['admin'], acme(), {
    'PUT /api/policy': () => json({ code: 'UNKNOWN_COUNTRY', what: ['PT'] }, 422),
  })
  await fill(user, 'Everywhere, Lunch, CHF', '32')
  await save(user)
  expect(await screen.findByText(/^Not saved\. This country is not known.* Portugal\.$/)).toBeInTheDocument()
  expect(gap('Everywhere, Lunch, CHF')).toHaveValue('32')
})

function withoutPolicy() {
  const company = acme()
  company.places = []
  Object.assign(company.policy, { isSet: false, changedOn: null, version: 2, rules: NO_RULES })
  Object.assign(company.policy, { nights: { elsewhere: null, places: 0 }, teams: [] })
  return company
}

test('a company without a policy starts from an example, whose sources are named', async () => {
  const company = withoutPolicy()
  const { user, sent } = await open(['admin'], company)
  expect(screen.queryByRole('link', { name: 'See it as an employee' })).not.toBeInTheDocument()
  expect(await screen.findByText(/up to CHF 180/)).toBeInTheDocument()
  // The rules that count already are not hidden by it.
  expect(
    screen.getByText(/Missing receipt, Late expense, Probable duplicate and the limit of 1 category/),
  ).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Start from an example' }))
  expect(screen.getByText('This policy is not saved yet. Nobody else sees it.')).toBeInTheDocument()
  expect(gap('Everywhere, Dinner, CHF')).toHaveValue('45')
  expect(screen.getByRole('link', { name: 'Schweizerische Steuerkonferenz' })).toHaveAttribute(
    ...(['href', 'https://tax.example/model'] as const),
  )
  expect(screen.getByText(/This amount is only an example: a tax allowance of another country/)).toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  expect(sent()).toEqual([])

  await fill(user, 'A night everywhere else, CHF', '190')
  await save(user)
  await isSaved()
  const night = { country: null, city: null, cityId: null, amount: 19_000, expectedAmount: null }
  expect(sent()).toEqual([
    { key: 'PUT /api/policy/places', body: { mode: 'replace', places: [night] } },
    { key: 'PUT /api/policy', body: { ...EXAMPLE.rules, version: 2 } },
  ])
  expect(await screen.findByText('CHF 190 everywhere')).toBeInTheDocument()
  expect(screen.queryByText(/These amounts are an example/)).not.toBeInTheDocument()
})

test('a company without a policy can start empty, and is asked for the night that its rule needs', async () => {
  const { user, sent } = await open(['admin'], withoutPolicy())
  await user.click(screen.getByRole('button', { name: 'Start empty' }))
  expect(gap('Everywhere, Dinner, CHF')).toHaveValue('')
  expect(gap('Days before an expense is late')).toHaveValue('60')
  await choose(user, 'A night in a hotel', 'Warns')
  await choose(user, 'Meals', 'Warns')
  await save(user)
  expect(gap('A night everywhere else, CHF')).toHaveAccessibleDescription('Enter an amount, such as 50.')
  expect(gap('Everywhere, Breakfast, CHF')).toHaveAccessibleDescription(/Enter at least one amount/)
  // The limit for a day is enough.
  await fill(user, 'Everywhere, Whole day, CHF', '80')
  await fill(user, 'A night everywhere else, CHF', '170')
  await save(user)
  await isSaved()
  expect(sent().map(({ key }) => key)).toEqual(['PUT /api/policy/places', 'PUT /api/policy'])
})

test('an amount for everywhere else that somebody else entered meanwhile is said, and the typed one stays', async () => {
  const company = acme()
  company.places = []
  company.policy.nights = { elsewhere: null, places: 0 }
  let isFirst = true
  const { user, sent } = await open(['admin'], company, {
    'PUT /api/policy/places': (body: { places: { amount: number }[] }) => {
      const elsewhere = isFirst ? 25_000 : (body.places[0]?.amount ?? 0)
      company.policy = { ...company.policy, nights: { elsewhere, places: 0 } }
      if (!isFirst) return json({ added: 0, changed: 1, unchanged: 0 })
      isFirst = false
      return json({ code: 'CHANGED_MEANWHILE', what: ['everywhere'] }, 409)
    },
  })
  const night = 'A night everywhere else, CHF'
  await fill(user, night, '150')
  expect(screen.getByText('1 change is not saved yet.')).toBeInTheDocument()
  await save(user)
  const said = await screen.findByText(/Someone else entered .* a night for everywhere else meanwhile/)
  expect(said).toHaveTextContent(/^Not saved\. Someone else entered CHF.250 .* You typed CHF.150\./)
  expect(screen.getByText('250', { selector: 'del' })).toBeInTheDocument()
  expect(gap(night)).toHaveValue('150')
  expect(sent()).toHaveLength(1)
  // It waits like everything else that is typed here.
  await user.click(screen.getByRole('link', { name: /^Hotels by place/ }))
  await user.click(await screen.findByRole('link', { name: 'Policy and rules', current: false }))
  expect(await screen.findByRole('textbox', { name: night })).toHaveValue('150')
  expect(screen.getByText('1 change is not saved yet.')).toBeInTheDocument()
  await save(user)
  await isSaved()
  expect(
    sent().flatMap(({ key, body }) => (key.endsWith('places') ? (body as { places: object[] }).places : [])),
  ).toEqual(
    [null, 25_000].map((expectedAmount) => ({
      ...{ country: null, city: null, cityId: null, amount: 15_000, expectedAmount },
    })),
  )
  expect(await screen.findByText('CHF 150 everywhere')).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: night })).not.toBeInTheDocument()
})

test('an amount of the example does not stand beside the one that the person entered on the page of the hotels', async () => {
  const company = withoutPolicy()
  const { user } = await open(['admin'], company)
  await screen.findByText(/up to CHF 180/)
  await user.click(screen.getByRole('button', { name: 'Start from an example' }))
  await user.click(screen.getByRole('link', { name: /^Hotels by place/ }))
  await screen.findByRole('heading', { name: 'Hotels by place', level: 1 })
  company.policy.nights = { elsewhere: 20_000, places: 0 }
  await user.click(screen.getByRole('link', { name: 'Policy and rules', current: false }))
  expect(await screen.findByText('CHF 200 everywhere')).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'A night everywhere else, CHF' })).not.toBeInTheDocument()
})

test('the amount of the example for everywhere else stays when a place gets one, and is saved with the sheet', async () => {
  const company = withoutPolicy()
  const { user, sent } = await open(['admin'], company)
  await screen.findByText(/up to CHF 180/)
  await user.click(screen.getByRole('button', { name: 'Start from an example' }))
  await user.click(screen.getByRole('link', { name: /^Hotels by place/ }))
  await user.click(await screen.findByRole('button', { name: 'Add a place' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('radio', { name: 'A whole country' }))
  await user.selectOptions(dialog.getByLabelText('Country'), 'Portugal')
  await user.type(dialog.getByLabelText('A night, up to (CHF)'), '160')
  await user.click(dialog.getByRole('button', { name: 'Add the place' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  company.policy.nights = { elsewhere: null, places: 1 }
  await user.click(screen.getByRole('link', { name: 'Policy and rules', current: false }))
  expect(await screen.findByRole('textbox', { name: 'A night everywhere else, CHF' })).toHaveValue('180')
  expect(screen.getByText('1 place')).toBeInTheDocument()
  await save(user)
  await isSaved()
  const night = { country: null, city: null, cityId: null, amount: 18_000, expectedAmount: null }
  expect(sent()).toEqual([
    { key: 'POST /api/policy/places', body: expect.objectContaining({ country: 'PT', amount: 16_000 }) },
    { key: 'PUT /api/policy/places', body: { mode: 'replace', places: [night] } },
    { key: 'PUT /api/policy', body: expect.anything() },
  ])
})

test('where places have amounts and nobody entered one for everywhere else, the sheet does not ask for it', async () => {
  const company = acme()
  company.policy.nights = { elsewhere: null, places: 3 }
  const { user, sent } = await open(['admin'], company)
  expect(screen.queryByRole('textbox', { name: 'A night everywhere else, CHF' })).not.toBeInTheDocument()
  await fill(user, 'Everywhere, Lunch, CHF', '32')
  await save(user)
  await isSaved()
  expect(sent().map(({ key }) => key)).toEqual(['PUT /api/policy'])
})

test('on the pages that the sheet leads to, the browser asks too while something waits to be saved', async () => {
  const { user } = await open(['admin'], acme(), {
    'GET /api/policy/official-nights': () => json({ code: 'RATE_UNKNOWN' }, 404),
  })
  const toSheet = async () => {
    await user.click(screen.getByRole('link', { name: 'Policy and rules', current: false }))
    await screen.findByRole('textbox', { name: 'Everywhere, Dinner, CHF' })
  }
  const toHotels = async () => {
    await user.click(screen.getByRole('link', { name: /^Hotels by place/ }))
    await screen.findByRole('heading', { name: 'Hotels by place', level: 1 })
  }
  await fill(user, 'Everywhere, Dinner, CHF', '61')
  await toHotels()
  expect(asksBeforeClosing()).toBe(true)
  for (const [link, title] of [
    ['Paste a list', 'Paste a list'],
    ['Official list', 'Take over the official list'],
  ] as const) {
    await user.click(await screen.findByRole('button', { name: link }))
    await screen.findByRole('heading', { name: title, level: 1 })
    expect(asksBeforeClosing(), title).toBe(true)
    await user.click(screen.getByRole('link', { name: 'Hotels by place', current: false }))
    await screen.findByRole('heading', { name: 'Hotels by place', level: 1 })
  }
  await toSheet()
  await user.click(screen.getByRole('link', { name: /^Exceptions for a team/ }))
  await screen.findByRole('heading', { name: 'Exceptions for a team', level: 1 })
  expect(asksBeforeClosing()).toBe(true)
  await toSheet()
  // What was typed and taken back again is nothing to lose.
  await fill(user, 'Everywhere, Dinner, CHF', '45')
  await toHotels()
  expect(asksBeforeClosing()).toBe(false)
})

test('an accountant reads the policy, and cannot change it', async () => {
  await open(['accountant'])
  expect(screen.getByText('An administrator sets these rules.')).toBeInTheDocument()
  const page = within(screen.getByRole('main'))
  expect(page.getByText('With guests').closest('p')).toHaveTextContent(
    'With guests up to CHF 80 a person, with their names',
  )
  expect(page.queryByRole('radio')).not.toBeInTheDocument()
  expect(page.queryByRole('textbox')).not.toBeInTheDocument()
  expect(page.queryByRole('combobox')).not.toBeInTheDocument()
  expect(page.queryByRole('button', { name: /^(Change|Add|Remove)/ })).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('an accountant reads the rules that count where there is no policy', async () => {
  await open(['accountant'], withoutPolicy())
  expect(screen.getByText(/Nobody has written a policy yet/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start empty' })).not.toBeInTheDocument()
  expect(screen.getByText('Sent').closest('p')).toHaveTextContent('Sent within 60 days')
})

test('a distance is said in miles where the company uses them', async () => {
  const company = acme()
  Object.assign(company.settings, { distanceUnit: 'mile' })
  const { user, sent } = await open(['admin'], company)
  expect(gap('Miles from which a flight is long')).toHaveValue('2,175')
  await fill(user, 'Everywhere, Lunch, CHF', '32')
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({ longFlightFromKm: 3_500 })
  await fill(user, 'Miles from which a flight is long', '3000')
  await save(user)
  await isSaved()
  expect(sent()[1]?.body).toMatchObject({ longFlightFromKm: 4_828 })
})

test('the history says in words who changed what', async () => {
  const actor = { userId: idOf(99), name: 'Anna Rossi' }
  const at = '2027-01-01T09:00:00.000Z'
  const entry = (id: number, before: unknown, after: unknown) => ({
    ...{ id: idOf(id), actor, at, area: 'rule', targetId: null, before, after },
  })
  const { rules } = acme().policy
  const [everywhere, portugal] = rules.meals.amounts
  const night = { subject: 'night', country: 'CH', city: 'Zurich', cityId: 1, amount: 22_000 }
  const asked: (string | null)[] = []
  const { user } = await open(['admin'], acme(), {
    'GET /api/setting-changes': (_: unknown, request: Request) => {
      const before = new URL(request.url).searchParams.get('before')
      asked.push(before)
      if (before !== null) return json({ changes: [entry(90, { policy: false }, { policy: true })], next: null })
      return json({
        next: 'more',
        changes: [
          entry(
            81,
            { meals: rules.meals, limits: rules.limits, words: null },
            {
              meals: {
                level: 'block',
                amounts: [
                  { ...everywhere, dinner: 5_000 },
                  { ...portugal, day: 6_000 },
                ],
              },
              ...{ limits: [], words: 'Ask first.' },
            },
          ),
          entry(82, night, { ...night, amount: 24_000 }),
          entry(83, night, null),
          entry(
            84,
            { places: [night] },
            {
              source: 'official-nights',
              places: [
                { ...night, amount: 18_100 },
                { ...night, city: 'Bern' },
              ],
            },
          ),
          entry(85, null, { teamId: idOf(41), subject: 'long-flight', travelClass: 'business' }),
          entry(86, { days: 90 }, { days: 30 }),
          entry(87, null, { kind: 'limit', categoryId: idOf(2), amount: 25_000, days: null, level: 'warn' }),
          entry(88, { longFlight: rules.longFlight }, { longFlight: { level: null, days: 30, travelClass: null } }),
          entry(
            89,
            {
              places: [
                { ...night, amount: 18_100 },
                { ...night, city: 'Bern' },
              ],
            },
            { source: 'official-nights-undone', places: [night] },
          ),
        ],
      })
    },
  })
  await user.click(screen.getByRole('heading', { name: 'History' }))
  const lines = async () =>
    (await screen.findAllByText(/./, { selector: 'details ol ul li' })).map(({ textContent }) =>
      textContent?.replaceAll('\u00a0', ' '),
    )
  expect(await lines()).toEqual([
    'Meals: Blocks. Before: Warns.',
    'Dinner, Everywhere: CHF 50. Before: CHF 45.',
    'Whole day, Portugal: CHF 60. New.',
    'Meals, for each expense: removed. Before: CHF 30, Warns.',
    '“In your own words” was written anew.',
    'A night, Zurich: CHF 240. Before: CHF 220.',
    'A night, Zurich: removed. Before: CHF 220.',
    'The official list was taken over, with 2 amounts.',
    'A night, Zurich: CHF 181. Before: CHF 220.',
    'Management, Flight above 3,500 km: business. New.',
    'Late expense: 30 days. Before: 90 days.',
    'Hotels, for each expense: CHF 250, Warns. New.',
    'Long flight: 30 days, Off. Before: 30 days, premium economy, Informs.',
    'The official list was undone, with 2 amounts.',
    'A night, Zurich: CHF 220. Before: CHF 181.',
  ])
  expect(screen.getAllByText('Anna Rossi')).toHaveLength(9)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Show older changes' }))
  expect(await screen.findByText('The first policy was saved.')).toBeInTheDocument()
  expect(asked).toEqual([null, 'more'])
})

const PART = 'What Reimbear knows about your country'
/** The line of a topic in that part. */
const topic = (name: string) => {
  const line = within(screen.getByRole('region', { name: PART }))
    .getByRole('heading', { level: 3, name })
    .closest('li')
  if (line === null) throw new Error(`${name} is not on a line`)
  return line
}
const linkIn = (name: string, text: string) => within(topic(name)).getByRole('link', { name: text })

/** Kenya, for which there are no rules, and where nobody has entered anything yet. */
function inKenya(taxMode: 'printed' | 'rates' = 'printed') {
  const company = acme()
  Object.assign(company.settings, {
    ...{ country: 'KE', currency: 'KES', timeZone: 'Africa/Nairobi', taxMode, retentionYears: null },
    countryRules: { checked: false, retentionYears: null, sources: [] },
  })
  company.vatRates = { country: null, own: [], ownOnOtherDays: [] }
  company.mileage.country.options = []
  return company
}

test('what comes from us stands on a line for each topic, with its source and who checked it', async () => {
  await open(['admin'])
  expect(screen.getByText('Switzerland, CHF')).toBeInTheDocument()
  expect(screen.getByText('Not checked yet')).toBeInTheDocument()
  expect(screen.getByText(/^No local accountant has checked these rules yet/)).toBeInTheDocument()
  expect(await screen.findByText('8.1%')).toBeInTheDocument()
  expect(topic('Taxes')).toHaveTextContent(/2\.6%.*From Reimbear$/)
  expect(linkIn('Taxes', 'Open the tax rates')).toHaveAttribute('href', '/settings/accounting#vat-rates')
  expect(within(topic('Taxes')).getByRole('link', { name: /tax\.example.*vat/ })).toHaveAttribute(
    'href',
    'https://tax.example/vat',
  )
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent('The official rates of the country.'))
  expect(linkIn('Mileage', 'Open the mileage rates')).toHaveAttribute('href', '/settings/mileage')
  expect(within(topic('Mileage')).getByRole('link', { name: /tax\.example.*mileage/ })).toBeInTheDocument()
  expect(topic('Keeping receipts')).toHaveTextContent(/could not confirm what the law asks for.*at least 10 years/)
  expect(topic('Keeping receipts')).toHaveTextContent(/law\.example.*gives no certain value/)
  expect(topic('Bank files')).toHaveTextContent(/pain\.001, which banks take, in CHF/)
  expect(within(screen.getByRole('region', { name: PART })).queryByText('Missing')).not.toBeInTheDocument()
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('a period that the law was found to ask for is said as such, beside the longer one of the company', async () => {
  const company = acme()
  company.settings.retentionYears = 12
  const { sources } = company.settings.countryRules
  company.settings.countryRules.sources = sources.map((source) => ({ ...source, confirmed: true }))
  await open(['accountant'], company)
  expect(topic('Keeping receipts')).toHaveTextContent(
    /The law asks for at least 10 years\..*Your company keeps them for 12 years\./,
  )
})

test('where we have no rules, each line says what is missing and leads to where it is entered', async () => {
  await open(['admin'], inKenya('rates'))
  expect(screen.getByText('Kenya, KES')).toBeInTheDocument()
  // There is nothing that an accountant could have checked.
  expect(screen.queryByText('Not checked yet')).not.toBeInTheDocument()
  expect(screen.queryByText(/has checked these rules/)).not.toBeInTheDocument()
  expect(screen.getByText(/^Reimbear has no rules of its own for this country\./)).toBeInTheDocument()
  await waitFor(() => expect(topic('Taxes')).toHaveTextContent(/nobody has entered its rates yet.*Missing$/))
  expect(linkIn('Taxes', 'Open the tax rates')).toHaveAttribute('href', '/settings/accounting#vat-rates')
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent(/Nobody has set a rate yet\..*Missing$/))
  expect(linkIn('Mileage', 'Open the mileage rates')).toHaveAttribute('href', '/settings/mileage')
  expect(topic('Keeping receipts')).toHaveTextContent(/Nobody has entered how long\..*Missing$/)
  await userEvent.click(linkIn('Keeping receipts', 'Go to the period'))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'How long receipts are kept' })).toHaveFocus())
  expect(topic('Bank files')).toHaveTextContent(/No file for your bank\. You get a list to type from/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})

test('where we have no rules, what the company entered is said to be its own', async () => {
  const company = inKenya('rates')
  company.vatRates.own = [{ id: idOf(31), label: 'VAT', rate: 1600, from: '2026-01-01', until: null }]
  company.mileage.rates = [ownRate(41, {})]
  company.settings.retentionYears = 1
  await open(['accountant'], company)
  await waitFor(() => expect(topic('Taxes')).toHaveTextContent(/entered these rates: 16%\..*Your company$/))
  await waitFor(() => expect(topic('Mileage')).toHaveTextContent(/Your company set its own rates\..*Your company$/))
  expect(topic('Keeping receipts')).toHaveTextContent(/keeps them for 1 year\..*Your company$/)
  expect(screen.getByText('1 year, counted from the end of the year in which they were sent.')).toBeInTheDocument()
})

test('a company that keeps its taxes as printed misses no rates, and one in euros outside the 28 has no file', async () => {
  const company = inKenya()
  Object.assign(company.settings, { country: 'MC', currency: 'EUR' })
  await open(['admin'], company)
  expect(topic('Taxes')).toHaveTextContent(/^TaxesKept as each receipt prints them, and part of the cost\./)
  expect(topic('Taxes')).not.toHaveTextContent('Missing')
  expect(topic('Bank files')).toHaveTextContent('No file for your bank.')
})

test('in a country without rules, the page says what is not known, and takes any period', async () => {
  const company = inKenya()
  const { user, sent } = await open(['admin'], company)
  expect(await screen.findByText('Kenya, KES')).toBeInTheDocument()
  expect(screen.getByText(/^Nothing is erased until you enter/)).toBeInTheDocument()
  expect(screen.getByText(/^Reimbear has no rules for your country\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveValue('')
  expect(years).toHaveAccessibleDescription(/one year more if your books close on another day, and one more if the law/)
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(years).toHaveAccessibleDescription(/Enter a whole number from 1 to 30\./)
  await user.type(years, '7')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { retentionYears: 7 } }]))
  expect(await screen.findByText('Saved. Receipts are kept for 7 years.')).toBeInTheDocument()
})

test('receipts are not kept for less than the country asks, which the page and the dialog say', async () => {
  const { user, sent } = await open(['admin'])
  expect(screen.getByText(/^The minimum for your country is 10 years\./)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveAccessibleDescription(/^At least 10 for your country\./)
  await user.clear(years)
  await user.type(years, '5')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(years).toHaveAccessibleDescription(/Enter a whole number from 10 to 30\./)
  expect(sent()).toEqual([])
})

test('a shorter period is said to leave the receipts that are here as they are', async () => {
  const company = acme()
  company.settings.retentionYears = 30
  const { user } = await open(['admin'], company)
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  expect(years).toHaveAccessibleDescription(/A shorter one counts only for receipts sent from now on/)
  await user.clear(years)
  await user.type(years, '12')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/Those already sent keep the longer period\.$/, { selector: 'p' })).toBeInTheDocument()
  expect(screen.getByText(/^12 years, counted/)).toBeInTheDocument()
})

test('a period that the server finds too short stays in its field', async () => {
  const { user, sent } = await open(['admin'], acme(), {
    'PATCH /api/accounting-settings': () => json({ code: 'RETENTION_TOO_SHORT' }, 422),
  })
  await user.click(screen.getByRole('button', { name: 'Change: How long receipts are kept' }))
  const years = screen.getByLabelText('Number of years')
  await user.clear(years)
  await user.type(years, '11')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(years).toHaveAccessibleDescription(/Receipts have to be kept longer than this/))
  expect(sent()).toEqual([{ key: 'PATCH /api/accounting-settings', body: { retentionYears: 11 } }])
})

test('an address that names the period of the receipts leads to it', async () => {
  signInTo(acme(), ['admin'])
  renderApp('/settings/rules#retention')
  await waitFor(() => expect(screen.getByRole('heading', { name: 'How long receipts are kept' })).toHaveFocus())
})

const which = (name = 'Which amount do you mean?') => screen.queryAllByRole('group', { name })

/** A company whose currency has three decimals, where a mark before three digits can mean two things. */
function inDinars() {
  const company = acme()
  Object.assign(company.settings, { currency: 'KWD' })
  Object.assign(company.policy.rules, { receipt: { level: 'warn', above: 12_500 } })
  return company
}

test('in dinars, an amount that can mean two is asked about before anything is saved', async () => {
  const { user, sent } = await open(['admin'], inDinars())
  const receipt = 'Amount from which a receipt is needed, KWD'
  // The page writes it as 12.500, and leaves no doubt about that, nor does it ask about it with another change.
  expect(gap(receipt)).toHaveValue('12.500')
  expect(which()).toHaveLength(0)
  await choose(user, 'Probable duplicate', 'Blocks')

  await fill(user, receipt, '1,284')
  expect(which()).toHaveLength(1)
  await save(user)
  expect(gap(receipt)).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
  expect(sent()).toEqual([])
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])

  await user.click(screen.getByRole('button', { name: /^KWD\s1\.284$/ }))
  expect(gap(receipt)).toHaveFocus()
  expect(gap(receipt)).toHaveValue('1.284')
  expect(which()).toHaveLength(0)

  // In the table of the meals, the questions stand under their line, each with its meal.
  await fill(user, 'Everywhere, Lunch, KWD', '9.500')
  await fill(user, 'Everywhere, Dinner, KWD', '1.300')
  expect(which()).toHaveLength(2)
  await save(user)
  expect(gap('Everywhere, Dinner, KWD')).toHaveAccessibleDescription(/“1\.300” can be read/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
  await user.click(screen.getByRole('button', { name: /^KWD\s9\.500$/ }))
  await user.click(screen.getByRole('button', { name: /^KWD\s1,300\.000$/ }))
  expect(gap('Everywhere, Dinner, KWD')).toHaveValue('1300')
  await save(user)
  await isSaved()
  expect(sent()).toHaveLength(1)
  expect(sent()[0]?.body).toMatchObject({
    receipt: { level: 'warn', above: 1_284 },
    meals: { amounts: [{ lunch: 9_500, dinner: 1_300_000 }, {}] },
  })
})

test('in dinars, a limit that can mean two amounts is not added before the answer', async () => {
  const { user, sent } = await open(['admin'], inDinars())
  await user.click(screen.getByRole('button', { name: 'Add a limit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Add a limit' }))
  await user.selectOptions(dialog.getByLabelText('For which category'), 'Meals')
  await user.selectOptions(dialog.getByLabelText('For each'), 'year')
  const amount = dialog.getByLabelText('Up to, in KWD')
  await user.type(amount, '1,284')
  await user.click(dialog.getByRole('button', { name: 'Add the limit' }))
  expect(amount).toHaveAccessibleDescription(/“1,284” can be read as two amounts/)
  await user.click(dialog.getByRole('button', { name: /^KWD\s1\.284$/ }))
  await user.click(dialog.getByRole('button', { name: 'Add the limit' }))
  expect(gap('Meals, for each year, KWD')).toHaveValue('1.284')
  expect(which()).toHaveLength(0)
  await save(user)
  await isSaved()
  expect(sent()[0]?.body).toMatchObject({
    limits: [{ unit: 'expense' }, { categoryId: idOf(1), unit: 'year', amount: 1_284, level: 'warn' }],
  })
})
