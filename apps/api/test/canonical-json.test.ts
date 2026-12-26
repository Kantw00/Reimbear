import { expect, test } from 'vitest'
import { canonicalJson } from '../src/audit/canonical-json.ts'

test('keys are sorted at every depth and nothing separates the parts', () => {
  expect(canonicalJson({ b: [{ z: 1, a: 2 }, 'x'], a: { d: null, c: true } })).toBe(
    '{"a":{"c":true,"d":null},"b":[{"a":2,"z":1},"x"]}',
  )
})

test('the order in which keys were set does not matter', () => {
  expect(canonicalJson({ one: 1, two: 2, three: 3 })).toBe(canonicalJson({ three: 3, two: 2, one: 1 }))
})

test('keys are sorted by UTF-16 code unit, not by length or alphabet', () => {
  expect(canonicalJson({ é: 1, z: 2, aa: 3, b: 4, Z: 5, '🐻': 6, '\uffff': 7 })).toBe(
    '{"Z":5,"aa":3,"b":4,"z":2,"é":1,"🐻":6,"\uffff":7}',
  )
})

test('numbers and strings are written as JSON.stringify writes them', () => {
  expect(canonicalJson([1e21, 1e-7, -0, 0.1 + 0.2, Number.MAX_SAFE_INTEGER, 'a"b\n', ''])).toBe(
    '[1e+21,1e-7,0,0.30000000000000004,9007199254740991,"a\\"b\\n",""]',
  )
})

test('a key without a value is left out', () => {
  expect(canonicalJson({ kept: 1, absent: undefined })).toBe('{"kept":1}')
})

test('the result reads back as the same value', () => {
  const value = { list: [1, 'two', null, false, {}], nested: { '': [] }, text: 'Zürich, 東京' }
  expect(JSON.parse(canonicalJson(value))).toEqual(value)
})

test('a value that JSON cannot hold exactly is refused', () => {
  const refused = [
    Number.NaN,
    Number.NEGATIVE_INFINITY,
    undefined,
    10n,
    new Date(0),
    new Map(),
    Object.create(null),
    () => 1,
    Symbol('s'),
    '\ud800',
    'nul\u0000character',
    { '\udc00': 1 },
    [undefined],
    { deep: [{ amount: Number.NaN }] },
  ]
  for (const value of refused) {
    expect(() => canonicalJson(value)).toThrow(TypeError)
  }
})
