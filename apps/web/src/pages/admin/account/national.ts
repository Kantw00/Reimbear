import type { paths } from '@reimbear/api-types'
import { ANY_COUNTRY_CODES } from '@reimbear/core'
import { accountKindsOf, accountTypesOf, bankCodeOf, type NationalAccount, nationalProblems } from '@reimbear/payments'
import { useTranslation } from '../../../i18n/index.ts'

type Request = paths['/api/bank-account']['put']['requestBody']['content']['application/json']

/** An account without an IBAN as it is typed: its number twice, because nothing else tells a wrong digit. */
export type TypedNational = NationalAccount & { again: string }

/** The countries in which somebody can have an account without an IBAN. */
export const NATIONAL_COUNTRIES: ReadonlySet<string> = new Set(
  ANY_COUNTRY_CODES.filter((country) => accountKindsOf(country).includes('national')),
)

/** An account that nobody has typed yet. Where every account has an IBAN, the person says the country first. */
export const emptyNational = (country: string): TypedNational => ({
  country: NATIONAL_COUNTRIES.has(country) ? country : '',
  ...{ accountNumber: '', again: '', bankCode: '', branchCode: '', bankName: '' },
})

/**
 * What the form for an account starts with in a country: null for an IBAN. Where people know other numbers, such as a
 * sort code, those come first.
 */
export function firstNational(country: string): TypedNational | null {
  const kinds = accountKindsOf(country)
  const isKnown = bankCodeOf(country).kind !== 'bank-code'
  return kinds.includes('national') && (isKnown || !kinds.includes('iban')) ? emptyNational(country) : null
}

/**
 * A number as the server keeps it. Where we know the numbers, that is without what people write between the digits, and
 * only a to z has a capital, so that no other sign becomes a letter. Elsewhere every sign can mean something.
 */
const asKept = (number: string, country: string) =>
  bankCodeOf(country).kind === 'bank-code'
    ? number.trim()
    : number.replace(/[\s-]/g, '').replace(/[a-z]/g, (letter) => letter.toUpperCase())

const FIELDS = ['country', 'bank-name', 'bank-code', 'branch-code', 'account-number', 'again', 'account-type'] as const
/** The parts of the form, in the order in which they stand there. */
export type NationalField = (typeof FIELDS)[number]

/** The fields that are not right, from the first one. */
export function wrongFields(typed: TypedNational): NationalField[] {
  const wrong = new Set<NationalField>(nationalProblems(typed))
  const [first, second] = [typed.accountNumber, typed.again].map((number) => asKept(number, typed.country))
  if (first !== second) wrong.add('again')
  // The server takes an account without it, which is then asked of the person again.
  if (typed.accountType === undefined && accountTypesOf(typed.country).length > 0) wrong.add('account-type')
  return FIELDS.filter((field) => wrong.has(field))
}

/** What is sent of it. A code that the country does not have is not. */
export function requestOfNational(typed: TypedNational): NonNullable<Request['national']> {
  const { country, accountNumber, bankCode, branchCode, bankName, accountType } = typed
  return {
    ...{ country, accountNumber, bankName },
    ...(bankCode.trim() !== '' && { bankCode }),
    ...(branchCode.trim() !== '' && { branchCode }),
    ...(accountType !== undefined && { accountType }),
  }
}

/** The numbers of an account with their names, as its owner and whoever confirms it compare them. */
export function useAccountLines() {
  const { t } = useTranslation()
  return (account: NationalAccount, countryName: string) => {
    const { country, accountNumber, bankCode, branchCode, bankName, accountType } = account
    const { kind } = bankCodeOf(country)
    return [
      { label: t('notices.bank.national.bankName'), value: bankName.trim() },
      { label: t('notices.bank.national.country'), value: countryName },
      ...(bankCode.trim() === '' && kind === 'bank-code'
        ? []
        : [{ label: t(`notices.bank.national.bankCode.${kind}`), value: bankCode.trim() }]),
      ...(kind === 'institution-transit' || kind === 'bank-branch'
        ? [{ label: t(`notices.bank.national.branchCode.${kind}`), value: branchCode.trim() }]
        : []),
      { label: t('notices.bank.national.accountNumber'), value: accountNumber.trim() },
      ...(accountType === undefined
        ? []
        : [{ label: t('notices.bank.national.accountType'), value: t(`notices.bank.national.types.${accountType}`) }]),
    ]
  }
}
