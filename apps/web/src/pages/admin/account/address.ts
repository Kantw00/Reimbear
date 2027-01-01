import type { paths } from '@reimbear/api-types'
import { requestOfNational, type TypedNational } from './national.ts'

type Request = paths['/api/bank-account']['put']['requestBody']['content']['application/json']

/** The postal address of whoever holds an account. */
export type Address = Request['address']

/** An account as it is typed. */
export type Typed = {
  iban: string
  /** The numbers of an account without an IBAN. Null for one that has an IBAN. */
  national: TypedNational | null
  name: string
  address: Required<Address>
}

/**
 * What is kept of it while the person signs in once more: of an account without an IBAN, the country of its bank. No
 * number of an account stays in a browser.
 */
export type Draft = Pick<Typed, 'name' | 'address'> & { bankCountry?: string }
export const DRAFT = 'bank-account'

/** What is sent: a part of the address that was left empty is not. */
export function requestOf({ iban, national, name, address }: Typed, password: string | undefined): Request {
  const { street, buildingNumber, ...rest } = address
  return {
    ...(national === null ? { iban } : { national: requestOfNational(national) }),
    name: name.trim(),
    address: {
      ...rest,
      ...(street.trim() !== '' && { street }),
      ...(buildingNumber.trim() !== '' && { buildingNumber }),
    },
    ...(password !== undefined && { password }),
  }
}
