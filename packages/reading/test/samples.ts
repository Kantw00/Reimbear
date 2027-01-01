import type { ReadingHints, ReceiptFields, ReceiptImage } from '../src/index.ts'

export const HINTS: ReadingHints = { today: '2026-12-26' }

/** Bytes that are easy to find again in a log or in an error. */
export const BYTES = 'the-bytes-of-the-photo-0123456789-abcdefghij'

/** The bytes that a file of each type starts with, then the text. */
export function picture(mediaType: ReceiptImage['mediaType'], text = BYTES): ReceiptImage {
  const starts = { 'image/jpeg': '\xff\xd8\xff', 'image/png': '\x89PNG\r\n\x1a\n', 'image/webp': 'RIFF\0\0\0\0WEBP' }
  return { bytes: Buffer.from(starts[mediaType] + text, 'latin1'), mediaType }
}

export const PHOTO = picture('image/jpeg')

/**
 * What the provider answers for a Swiss receipt of CHF 108.10, of which CHF 8.10 is VAT at the standard rate of 8.1%:
 * 100.00 x 8.1% = 8.10. The rate: https://www.estv.admin.ch/estv/en/home/value-added-tax/vat-rates-switzerland.html
 */
export const ANSWER = {
  is_receipt: true,
  country: { value: 'CH', certain: true },
  merchant: { value: 'Restaurant du Lac', certain: true },
  merchant_latin: null,
  date_printed: '20.12.2026',
  date: { value: '2026-12-20', certain: true },
  month_day: null,
  currency: { value: 'CHF', certain: true },
  total: { value: '108.10', certain: true },
  taxes: { value: [{ label: 'TVA', rate: '8.1', amount: '8.10' }], certain: true },
  tip: { value: '0', certain: true },
  kind: { value: 'meal', certain: true },
  language: 'fr',
  time: '',
  stay: { city: '', nights: 0, certain: true },
  journey: { by: 'none', from: '', to: '', departure: '', booked: '', certain: true },
}

/** The same receipt, as the package returns it. */
export const FIELDS: ReceiptFields = {
  merchant: { value: 'Restaurant du Lac', certain: true },
  merchantLatin: null,
  country: { value: 'CH', certain: true },
  date: { value: '2026-12-20', certain: true },
  datePrinted: '20.12.2026',
  total: { value: 10810, certain: true },
  currency: { value: 'CHF', certain: true },
  taxes: { value: [{ label: 'TVA', rate: 810, amount: 810 }], certain: true },
  tip: { value: 0, certain: true },
  kind: { value: 'meal', certain: true },
  language: 'fr',
}
