import { HIGHEST_TAX_RATE, isCountry } from '@reimbear/core'

/**
 * The highest rate of a tax that is no slip of the keyboard, in hundredths of a percent. In a country that we have rules
 * for, none comes near 30%. Elsewhere only the limit of the server is sure.
 */
export const highestRate = (country: string): number => (isCountry(country) ? 3000 : HIGHEST_TAX_RATE)
