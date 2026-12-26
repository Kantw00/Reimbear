import { expect, test } from 'vitest'
import { normalizeDomain, parseEmail } from '../src/auth/email-address.ts'

test('an address keeps what was typed and gives one form to compare', () => {
  expect(parseEmail(' Ada@Acme.Test ')).toEqual({
    address: 'Ada@Acme.Test',
    normalized: 'ada@acme.test',
    domain: 'acme.test',
  })
  expect(parseEmail("d'angelo+rome@acme.test")?.normalized).toBe("d'angelo+rome@acme.test")
})

test('every other printable character is accepted before the at sign', () => {
  const local = "az09.!#$%&'*+-/=?^_`{|}~"
  expect(parseEmail(`${local}@acme.test`)?.normalized).toBe(`${local}@acme.test`)
  expect(parseEmail('用户1@acme.test')?.normalized).toBe('用户1@acme.test')
})

test('an international domain is compared in its ASCII form', () => {
  expect(parseEmail('ada@bücher.test')?.domain).toBe('xn--bcher-kva.test')
  expect(parseEmail('ada@BÜCHER.test')?.normalized).toBe('ada@xn--bcher-kva.test')
})

test('two spellings of the same letters are the same address', () => {
  // A letter with an accent, as one character and as two. The capital J with a caron exists only as two.
  for (const [one, two] of [
    ['jos\u00e9@acme.test', 'jose\u0301@acme.test'],
    ['\u01f0@acme.test', 'J\u030c@acme.test'],
  ]) {
    expect(parseEmail(one)?.normalized).toBe(parseEmail(two)?.normalized)
  }
})

test('the normalized form is its own normalized form', () => {
  for (const typed of ['Ada@Acme.Test', 'J\u030cos\u00c9@BÜCHER.test', '\u0130@acme.test']) {
    const normalized = parseEmail(typed)?.normalized
    expect(normalized).toBeDefined()
    expect(parseEmail(normalized)?.normalized).toBe(normalized)
  }
})

test.each([
  ['two addresses', 'victim@other.test, x@acme.test'],
  ['a list of addresses', ['a@acme.test', 'b@acme.test']],
  ['two at signs', 'a@b@acme.test'],
  ['no at sign', 'acme.test'],
  ['angle brackets', '<a@acme.test>'],
  ['a line break', 'a\n@acme.test'],
  ['a space', 'a b@acme.test'],
  ['a semicolon', 'a;b@acme.test'],
  ['a quote', '"a"@acme.test'],
  ['a comment after the name', 'a(c)@acme.test'],
  ['a comment before the name', '(c)a@acme.test'],
  ['an opening parenthesis', 'a(b@acme.test'],
  ['a closing parenthesis', 'a)b@acme.test'],
  ['a group', 'x:a@acme.test'],
  ['an opening square bracket', 'a[b@acme.test'],
  ['a closing square bracket', 'a]b@acme.test'],
  ['a backslash', 'a\\b@acme.test'],
  ['a parenthesis of another script', 'a\uff08c\uff09@acme.test'],
  ['a final dot', 'a@acme.test.'],
  ['a final ideographic dot', 'a@acme.test\u3002'],
  ['an empty label in the domain', 'a@acme..test'],
  ['a domain of one label', 'a@localhost'],
  ['an IP address', 'a@127.0.0.1'],
  ['an invisible character', 'a\u200b@acme.test'],
  ['an invisible character in the domain', 'a@ac\u200bme.test'],
  ['a soft hyphen in the domain', 'a@ac\u00adme.test'],
  ['half of a surrogate pair', 'a\ud800@acme.test'],
  ['nothing before the at sign', '@acme.test'],
  ['nothing after the at sign', 'a@'],
  ['a path after the domain', 'a@acme.test/x'],
  ['an encoded character in the domain', 'a@acme%2Etest'],
  ['255 characters', `${'a'.repeat(245)}@acme.test`],
  ['a number', 1],
  ['nothing', undefined],
])('%s is not an address', (_what, value) => {
  expect(parseEmail(value)).toBeNull()
})

// Unicode counts most of these as letters or marks, and none of them shows.
test.each(['U+034F', 'U+115F', 'U+1160', 'U+17B4', 'U+180B', 'U+2800', 'U+3164', 'U+FE0F', 'U+FFA0', 'U+E0100'])(
  'the invisible character %s is not part of an address',
  (name) => {
    const character = String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    for (const value of [`a${character}@acme.test`, `${character}@acme.test`, `a@ac${character}me.test`]) {
      expect(parseEmail(value)).toBeNull()
    }
  },
)

test('254 characters are accepted', () => {
  expect(parseEmail(`${'a'.repeat(244)}@acme.test`)?.domain).toBe('acme.test')
})

test('a domain is one host name and nothing around it', () => {
  expect(normalizeDomain('Acme.Test')).toBe('acme.test')
  expect(normalizeDomain('Bücher.test')).toBe('xn--bcher-kva.test')
  const refused = ['', 'acme.test/x', 'acme.test#x', 'acme.test?x', 'acme.test\\x', 'acme%2Etest', 'acme.test:80']
  refused.push('ada@acme.test', 'ac\tme.test', 'ac me.test', 'acme_x.test', '[::1]', `${'a.'.repeat(125)}test`)
  for (const value of refused) expect(normalizeDomain(value), JSON.stringify(value)).toBeNull()
})

test('a domain has at least two labels, none of them empty', () => {
  for (const value of ['acme.test.', 'acme.test\u3002', '.acme.test', 'a..b', '.', '..', 'acme', 'localhost']) {
    expect(normalizeDomain(value), JSON.stringify(value)).toBeNull()
  }
  expect(normalizeDomain('acme\u3002test')).toBe('acme.test')
})

test('a label has 1 to 63 characters and no hyphen at either end', () => {
  for (const value of ['-a.test', 'a-.test', 'acme.-test', 'acme.test-', '-.test', `${'a'.repeat(64)}.test`]) {
    expect(normalizeDomain(value), JSON.stringify(value)).toBeNull()
  }
  for (const value of ['a.b', 'a-b.test', '3com.test', 'mail.acme.test', `${'a'.repeat(63)}.test`]) {
    expect(normalizeDomain(value)).toBe(value)
  }
})

test('an IP address is not a domain, however it is written', () => {
  for (const value of ['127.0.0.1', '127.1', '0x7f.1', '127.0.0.1.', '\uff11\uff12\uff17.0.0.1']) {
    expect(normalizeDomain(value), JSON.stringify(value)).toBeNull()
  }
})
