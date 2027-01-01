import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { tellReviewChanged } from '../../../app/slots/useReviewWaiting.ts'
import { CompanyDistanceUnit } from '../../../i18n/locale.ts'
import { VehicleYears } from './VehicleYears.tsx'

const TODAY = new Date('2026-05-10T12:00:00Z')
const estate = {
  ...{ userId: 'u-luc', person: 'Luc Morel', vehicleId: 'v-1', name: 'Blue estate', registration: 'AB-123-CD' },
  ...{ kind: 'car', metres: 4_000_000, paid: 1_707_00, scale: 2_544_00, difference: -837_00 },
}
const van = {
  ...{ ...estate, userId: 'u-ada', person: 'Ada Haas', vehicleId: 'v-2', name: 'Van', registration: 'IJ-9' },
  ...{ paid: 2_905_60, scale: 2_443_00, difference: 462_60 },
}
const yearOf = (year: number, ...vehicles: object[]) => json({ year, currency: 'EUR', vehicles })

test('accounting reads which year of a vehicle does not add up, this year and the last', async () => {
  const right = { ...estate, vehicleId: 'v-3', name: 'Moped', paid: 2_544_00, difference: 0 }
  mockApi({
    'GET /api/mileage/years/2026': () => yearOf(2026, estate, right),
    'GET /api/mileage/years/2025': () => yearOf(2025, van),
  })
  render(<VehicleYears today={TODAY} />)
  const lines = (await screen.findAllByRole('listitem')).map(({ textContent }) => textContent?.replace(/\s/g, ' '))
  expect(lines).toEqual([
    'Luc Morel, Blue estate (AB-123-CD), 2026: EUR 1,707.00 for 4,000 km, and the scale gives EUR 2,544.00. EUR 837.00 too little.',
    'Ada Haas, Van (IJ-9), 2025: EUR 2,905.60 for 4,000 km, and the scale gives EUR 2,443.00. EUR 462.60 too much.',
  ])
  expect(screen.getByText(/The next trip of the same vehicle and year sets it right/)).toBeInTheDocument()
  expect(await axeViolations(document.body)).toEqual([])
})

test('nothing is said while every year adds up, and it is asked again after a reversal', async () => {
  let vehicles: object[] = []
  const { calls } = mockApi({
    'GET /api/mileage/years/2026': () => yearOf(2026, ...vehicles),
    'GET /api/mileage/years/2025': () => yearOf(2025),
  })
  const { container } = render(<VehicleYears today={TODAY} />)
  await waitFor(() => expect(calls).toHaveLength(2))
  expect(container).toBeEmptyDOMElement()
  vehicles = [estate]
  act(() => tellReviewChanged())
  expect(await screen.findByText(/837\.00 too little/)).toBeInTheDocument()
})

test('when it could not be checked, the page says so and asks again', async () => {
  const user = userEvent.setup()
  let works = false
  mockApi({
    'GET /api/mileage/years/2026': () => (works ? yearOf(2026, estate) : json({ code: 'UNKNOWN' }, 500)),
    'GET /api/mileage/years/2025': () => yearOf(2025),
  })
  render(<VehicleYears today={TODAY} />)
  expect(await screen.findByText(/could not check whether the year of each vehicle adds up/)).toBeInTheDocument()
  works = true
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/837\.00 too little/)).toBeInTheDocument()
})

test('a company that counts in miles reads the year of a vehicle in miles', async () => {
  mockApi({
    'GET /api/mileage/years/2026': () => yearOf(2026, estate),
    'GET /api/mileage/years/2025': () => yearOf(2025),
  })
  render(
    <CompanyDistanceUnit value="mile">
      <VehicleYears today={TODAY} />
    </CompanyDistanceUnit>,
  )
  // 4,000 km / 1.609344
  expect(await screen.findByText(/for 2,485\.48\smi, and the scale/)).toBeInTheDocument()
})
