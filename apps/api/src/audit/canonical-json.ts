/**
 * Writes a value as JSON in the one form that depends on the value alone: object keys sorted, no spaces, numbers
 * and strings as `JSON.stringify` writes them (RFC 8785). Two values that are equal as JSON give the same text,
 * whatever the order in which their keys were set, which is what a hash needs.
 *
 * Throws a `TypeError` for what would not come back the same from a `jsonb` column: a number that is not finite,
 * a string with a NUL character or half of a surrogate pair, and anything that is not a string, a finite number,
 * a boolean, null, an array or a plain object, such as a `Date`, a `bigint` or a `Map`. A key whose value is
 * `undefined` is left out, as `JSON.stringify` does.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'string') {
    if (!value.isWellFormed() || value.includes('\u0000')) throw new TypeError('A string cannot be stored as JSON')
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('A number cannot be stored as JSON')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      // Keys are compared by UTF-16 code unit, which is how JavaScript compares strings.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, member]) => `${canonicalJson(key)}:${canonicalJson(member)}`)
    return `{${members.join(',')}}`
  }
  throw new TypeError(`A value of type ${typeof value} cannot be stored as JSON`)
}
