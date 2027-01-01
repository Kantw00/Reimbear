import { type AnyCountry, isCountry } from '@reimbear/core'
import type { Locale } from './email.ts'

/** VAT where we have rules. Elsewhere the tax can have another name, and the web app uses the same general words. */
const NAMES: Record<Locale, { vat: string; tax: string }> = {
  en: { vat: 'VAT', tax: 'tax' },
  fr: { vat: 'TVA', tax: 'taxe' },
  de: { vat: 'MWST', tax: 'Steuer' },
  it: { vat: 'IVA', tax: 'imposta' },
}

/** What an email calls the tax on purchases, for a company in this country. The article before it is the same. */
export function taxName(locale: Locale, country: AnyCountry): string {
  return isCountry(country) ? NAMES[locale].vat : NAMES[locale].tax
}

/** What an email called it before it had a value for it. Every company had VAT then. */
export const taxNameBefore = (locale: Locale): string => NAMES[locale].vat
