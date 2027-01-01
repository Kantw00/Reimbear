import { FACT_FIELDS } from './facts.ts'
import type { FormField } from './readingFields.ts'

/** The fields of the form by the name of the part of the page that holds them. */
const PARTS: Partial<Record<string, FormField>> = {
  merchant: 'merchant',
  merchantLatin: 'merchantLatin',
  spentOn: 'date',
  country: 'country',
  amount: 'total',
  currency: 'currency',
  lines: 'taxes',
  taxes: 'taxes',
  tip: 'tip',
  categoryId: 'kind',
  ...Object.fromEntries(FACT_FIELDS.map((name) => [name, name])),
}

/** The field that a place to type or to choose belongs to, or null for anything else on the page. */
export function fieldAt(place: EventTarget | null): FormField | null {
  if (!(place instanceof HTMLElement) || !place.matches('input, select, textarea')) return null
  return PARTS[place.closest<HTMLElement>('[data-field]')?.dataset.field ?? ''] ?? null
}

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>

/** Whether a key begins to change a date. The browser says nothing else of a date until the whole of it is there. */
export function isTypedInDate(place: EventTarget | null, { key, ctrlKey, metaKey, altKey }: Press): boolean {
  if (!(place instanceof HTMLInputElement) || place.type !== 'date' || ctrlKey || metaKey || altKey) return false
  return /^\S$/.test(key) || ['ArrowUp', 'ArrowDown', 'Backspace', 'Delete'].includes(key)
}
