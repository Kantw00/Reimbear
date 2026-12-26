import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

// Our check of the signature algorithms must read a document as the library that verifies it does.
test('our XML parser, XPath and signature library are the copies that node-saml uses', () => {
  const ours = createRequire(import.meta.url)
  const theirs = createRequire(ours.resolve('@node-saml/node-saml'))
  for (const name of ['@xmldom/xmldom', 'xpath', 'xml-crypto']) expect(ours.resolve(name)).toBe(theirs.resolve(name))
})
