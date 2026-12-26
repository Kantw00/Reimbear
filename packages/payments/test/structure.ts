import type { Node } from './xml.ts'

/**
 * The part of `pain.001.001.09` that the two standards let us use, copied by hand from their tables: chapter 4 of the
 * Swiss Payment Standards 2026 and chapter 2.1.1 of EPC132-08 (addresses in `pain001.ts`). The official schemas may not
 * be redistributed; `schema.test.ts` uses them where somebody has downloaded them.
 *
 * Each element has its children in their order, `?` for optional ones and `+` for repeated ones, or a pattern.
 */
type Structure = { [element: string]: Structure | RegExp }

const REFERENCE = /^(?![ /])(?!.*\/\/)[A-Za-z0-9+?/:().,' -]{1,35}(?<![ /])$/
const AMOUNT = /^(?!0\.00$)(0|[1-9]\d{0,9})\.\d\d$/
const SUM = /^(?!0\.00$)(0|[1-9]\d{0,15})\.\d\d$/
const DATE = /^\d{4}-\d\d-\d\d$/
const IBAN = /^[A-Z]{2}\d\d[A-Z0-9]{11,30}$/

type Format = { text: (length: number) => RegExp; name: number; debtorAgent: Structure }

/** Characters of the basic set, and no space at the ends. */
const basic = (length: number) => new RegExp(`^(?! )[A-Za-z0-9/?:().,'+ -]{1,${length}}(?<! )$`)

/** Characters of the Swiss set, and no space at the ends. */
const swiss = (length: number) =>
  new RegExp(`^(?! )[\\u0020-\\u007e\\u00a1-\\u00ac\\u00ae-\\u017fȘșȚț€]{1,${length}}(?<! )$`)

const bankNumber: Structure = { ClrSysMmbId: { ClrSysId: { Cd: /^CHBCC$/ }, MmbId: /^[1-9]\d{2,4}$/ } }
const noBic: Structure = { Othr: { Id: /^NOTPROVIDED$/ } }

function party({ text, name }: Format): Structure {
  return {
    Nm: text(name),
    PstlAdr: {
      'StrtNm?': text(70),
      'BldgNb?': text(16),
      'PstCd?': text(16),
      TwnNm: text(35),
      Ctry: /^[A-Z]{2}$/,
    },
  }
}

function document(format: Format, own: { header: Structure; footer: Structure; ids: Structure }): Structure {
  return {
    CstmrCdtTrfInitn: {
      GrpHdr: {
        MsgId: REFERENCE,
        CreDtTm: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/,
        NbOfTxs: /^[1-9]\d{0,4}$/,
        CtrlSum: SUM,
        InitgPty: { Nm: format.text(format.name) },
      },
      PmtInf: {
        PmtInfId: REFERENCE,
        PmtMtd: /^TRF$/,
        NbOfTxs: /^[1-9]\d{0,4}$/,
        CtrlSum: SUM,
        ...own.header,
        ReqdExctnDt: { Dt: DATE },
        Dbtr: party(format),
        DbtrAcct: { Id: { IBAN } },
        DbtrAgt: { FinInstnId: format.debtorAgent },
        ...own.footer,
        'CdtTrfTxInf+': {
          PmtId: own.ids,
          Amt: { InstdAmt: AMOUNT },
          Cdtr: party(format),
          CdtrAcct: { Id: { IBAN } },
          'RmtInf?': { Ustrd: format.text(140) },
        },
      },
    },
  }
}

const sepa = { header: { PmtTpInf: { SvcLvl: { Cd: /^SEPA$/ } } }, footer: { ChrgBr: /^SLEV$/ } }

export const EURO = document({ text: basic, name: 70, debtorAgent: noBic }, { ...sepa, ids: { EndToEndId: REFERENCE } })

export const EURO_FROM_SWITZERLAND = document(
  { text: basic, name: 70, debtorAgent: bankNumber },
  { ...sepa, ids: { EndToEndId: REFERENCE } },
)

export const FRANC = document(
  { text: swiss, name: 140, debtorAgent: bankNumber },
  { header: {}, footer: {}, ids: { InstrId: REFERENCE, EndToEndId: REFERENCE } },
)

/** Lists every place where an element is not what the structure says. */
export function deviations(node: Node, structure: Structure | RegExp, path = node.name): string[] {
  if (structure instanceof RegExp) {
    if (node.children.length > 0) return [`${path} has elements`]
    return structure.test(node.text) ? [] : [`${path}: ${JSON.stringify(node.text)}`]
  }
  const found: string[] = []
  const left = [...node.children]
  for (const [key, inside] of Object.entries(structure)) {
    const name = key.replace(/[?+]$/, '')
    let count = 0
    while (left[0]?.name === name && (count === 0 || key.endsWith('+'))) {
      found.push(...deviations(left.shift() as Node, inside, `${path}/${name}`))
      count += 1
    }
    if (count === 0 && !key.endsWith('?')) found.push(`${path}/${name} is missing`)
  }
  return [...found, ...left.map((extra) => `${path}/${extra.name} is not expected there`)]
}
