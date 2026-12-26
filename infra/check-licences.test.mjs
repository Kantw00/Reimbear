// Run with: node --test infra/check-licences.test.mjs

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { satisfies } from './check-licences.mjs'

const allowed = (...names) => {
  const list = new Set(names)
  return (name) => list.has(name)
}

test('one licence is allowed when it is in the list', () => {
  assert.equal(satisfies('MIT', allowed('MIT')), true)
  assert.equal(satisfies('GPL-2.0-only', allowed('MIT')), false)
  assert.equal(satisfies('mit', allowed('MIT')), false)
})

test('of a choice one side is enough, and of what counts together each side is needed', () => {
  assert.equal(satisfies('GPL-2.0-only OR MIT', allowed('MIT')), true)
  assert.equal(satisfies('MIT OR GPL-2.0-only', allowed('MIT')), true)
  assert.equal(satisfies('GPL-2.0-only OR SSPL-1.0', allowed('MIT')), false)
  assert.equal(satisfies('MIT AND ISC', allowed('MIT', 'ISC')), true)
  assert.equal(satisfies('MIT AND GPL-2.0-only', allowed('MIT')), false)
  assert.equal(satisfies('GPL-2.0-only AND MIT', allowed('MIT')), false)
})

test('AND binds tighter than OR, and parentheses go before both', () => {
  // MIT, or else the two others together.
  assert.equal(satisfies('MIT OR ISC AND SSPL-1.0', allowed('MIT')), true)
  assert.equal(satisfies('SSPL-1.0 AND ISC OR MIT', allowed('MIT')), true)
  // One of the first two, and always the last.
  assert.equal(satisfies('(MIT OR ISC) AND SSPL-1.0', allowed('MIT', 'ISC')), false)
  assert.equal(satisfies('(SSPL-1.0 OR (MIT AND ISC))', allowed('MIT', 'ISC')), true)
  assert.equal(satisfies('(MIT AND (ISC OR SSPL-1.0))', allowed('MIT', 'ISC')), true)
})

test('what cannot be read is not allowed, whatever is in it', () => {
  const everything = () => true
  for (const expression of ['', 'MIT OR', 'OR MIT', 'MIT AND', '(MIT', 'MIT)', '()', 'MIT ISC', '(MIT) ISC']) {
    assert.equal(satisfies(expression, everything), false, expression)
  }
  // An exception is no licence of the list, and somebody has to read it.
  assert.equal(satisfies('Apache-2.0 WITH LLVM-exception', allowed('Apache-2.0')), false)
  assert.equal(satisfies('SEE LICENSE IN LICENSE.txt', allowed('MIT')), false)
  assert.equal(satisfies('Unknown', allowed('MIT')), false)
})
