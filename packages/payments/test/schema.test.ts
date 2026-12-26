import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildPain001, type PaymentBatch } from '../src/index.ts'
import { euroBatch, HOSTILE, payment, swissEuroExample, swissFrancExample } from './fixtures.ts'

/**
 * Checks the documents with `xmllint` and the schema of SIX. The terms of SIX do not let us publish that file with the
 * code, so these tests run only where it has been downloaded:
 *
 * 1. Unpack https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-xml-schema-sps-2026-en.zip
 * 2. Set PAIN001_SCHEMA to the path of `pain.001.001.09.ch.03.xsd`.
 *
 * `structure.ts` holds the same rules for the elements that we write, and runs everywhere.
 */
const officialSchema = process.env.PAIN001_SCHEMA

describe.skipIf(!officialSchema)('the official schema', () => {
  let folder = ''
  let swissSchema = ''
  let isoSchema = ''

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'pain001-'))
    const official = readFileSync(officialSchema ?? '', 'utf8')
    // xmllint cannot subtract one class of characters from another, so the same set is written as ranges.
    const swiss = replaceOnce(
      official,
      '[\\p{IsBasicLatin}\\p{IsLatin-1Supplement}\\p{IsLatinExtended-A}€ȘșȚț-[\\p{C}]]+',
      '[&#x20;-&#x7e;&#xa0;-&#xac;&#xae;-&#x17f;€ȘșȚț]+',
    )
    swissSchema = join(folder, 'swiss.xsd')
    writeFileSync(swissSchema, swiss)
    // The Swiss schema contains the whole message of ISO 20022 and restricts it. Without the restriction it is the
    // message that the euro area uses.
    isoSchema = join(folder, 'iso.xsd')
    writeFileSync(
      isoSchema,
      replaceOnce(swiss, 'name="Document" type="Document_pain001_ch"', 'name="Document" type="Document"'),
    )
  })

  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  const validate = (schema: string, document: string) =>
    execFileSync('xmllint', ['--nonet', '--noout', '--schema', schema, '-'], { input: document, stdio: 'pipe' })

  const hostile = (batch: PaymentBatch): PaymentBatch => ({
    ...batch,
    debtor: { ...batch.debtor, name: HOSTILE },
    payments: [
      payment(batch, {
        text: HOSTILE,
        creditor: {
          ...payment(batch).creditor,
          name: HOSTILE,
          address: { street: HOSTILE, buildingNumber: '<1>', postCode: '&', town: HOSTILE, country: 'CH' },
        },
      }),
    ],
  })

  test.each([
    ['euros', euroBatch],
    ['euros from Switzerland', swissEuroExample],
    ['francs', swissFrancExample],
  ])('accepts %s', (_, batch) => {
    for (const document of [buildPain001(batch), buildPain001(hostile(batch))]) {
      expect(() => validate(isoSchema, document)).not.toThrow()
      if (batch !== euroBatch) expect(() => validate(swissSchema, document)).not.toThrow()
    }
  })

  test('refuses a document that is not in order', () => {
    const document = buildPain001(swissFrancExample).replace('<PmtMtd>TRF</PmtMtd>', '')
    expect(() => validate(swissSchema, document)).toThrow('PmtMtd')
  })
})

function replaceOnce(text: string, old: string, replacement: string): string {
  if (text.split(old).length !== 2) throw new Error(`The schema does not have ${old} once`)
  return text.replace(old, () => replacement)
}
