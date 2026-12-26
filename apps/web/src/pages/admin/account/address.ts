import type { paths } from '@reimbear/api-types'

type Request = paths['/api/bank-account']['put']['requestBody']['content']['application/json']

/** The postal address of whoever holds an account. */
export type Address = Request['address']

/** An account as it is typed. */
export type Typed = { iban: string; name: string; address: Required<Address> }

/** What is kept of it while the person signs in once more. The number of the account does not stay in a browser. */
export type Draft = Omit<Typed, 'iban'>
export const DRAFT = 'bank-account'

/** What is sent: a part of the address that was left empty is not. */
export function requestOf({ iban, name, address }: Typed, password: string | undefined): Request {
  const { street, buildingNumber, ...rest } = address
  return {
    iban,
    name: name.trim(),
    address: {
      ...rest,
      ...(street.trim() !== '' && { street }),
      ...(buildingNumber.trim() !== '' && { buildingNumber }),
    },
    ...(password !== undefined && { password }),
  }
}
