import type { Party, PaymentBatch } from '../src/index.ts'

export type Payment = PaymentBatch['payments'][number]

/**
 * The parties and accounts of the examples in the Swiss Payment Standards 2026, chapter 5.
 * https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-sps-2026-en.pdf
 */
export const exampleLtd: Party & { iban: string } = {
  name: 'EXAMPLE LTD',
  address: { postCode: '', town: 'SELDWYLA', country: 'CH' },
  iban: 'CH7280005000088877766',
}

const peterHaller: Party = {
  name: 'Peter Haller',
  address: { street: 'Rosenauweg', buildingNumber: '4', postCode: '8036', town: 'Zurich', country: 'CH' },
}

/** Payment group 2 of chapter 5.2: two SEPA payments. */
export const swissEuroExample: PaymentBatch = {
  id: 'PMTINF-02',
  createdAt: new Date('2023-02-15T09:30:47Z'),
  executeOn: '2023-02-18',
  currency: 'EUR',
  debtor: exampleLtd,
  payments: [
    {
      id: 'ENDTOENDID-002',
      creditor: {
        name: 'Robert Scheider SA',
        address: { street: 'Rue de la gare', buildingNumber: '24', postCode: '2501', town: 'Biel', country: 'CH' },
        iban: 'CH4221988000009522865',
      },
      amount: 847925,
      text: 'Invoice no. 408',
    },
    {
      id: 'ENDTOENDID-003',
      creditor: { ...peterHaller, iban: 'DE62007620110623852957' },
      amount: 342100,
      text: 'RF712348231',
    },
  ],
}

/**
 * The debtor, date and amount of payment group 1 of chapter 5.1, with the creditor and account of group 2: group 1 pays
 * a QR-bill, which is not a refund to a person.
 */
export const swissFrancExample: PaymentBatch = {
  id: 'PMTINF-01',
  createdAt: new Date('2023-02-15T09:30:47Z'),
  executeOn: '2023-02-22',
  currency: 'CHF',
  debtor: exampleLtd,
  payments: [
    {
      id: 'ENDTOENDID-001',
      creditor: { ...peterHaller, iban: 'CH4821966000009613388' },
      amount: 394975,
      text: 'Order from 10.02.2023',
    },
  ],
}

/** A company of the euro area that pays one person. */
export const euroBatch: PaymentBatch = {
  id: '0198f3a2-7c41-7d2e-9b1a-5f0c3e8d7a61',
  createdAt: new Date('2026-12-28T08:00:00.123Z'),
  executeOn: '2026-12-29',
  currency: 'EUR',
  debtor: {
    name: 'Société Exemple',
    address: { street: 'Rue de l’Église', buildingNumber: '12 bis', postCode: '75015', town: 'Paris', country: 'FR' },
    iban: 'FR1420041010050500013M02606',
  },
  payments: [
    {
      id: '0198f3a2-7c41-7d2e-9b1a-000000000001',
      creditor: {
        name: 'Zoë Müller',
        address: { street: 'Hauptstraße', buildingNumber: '1', postCode: '10115', town: 'Berlin', country: 'DE' },
        iban: 'DE89370400440532013000',
      },
      amount: 12345,
      text: 'Expenses 12/2026',
    },
  ],
}

/** The first payment of a batch, with some fields replaced. */
export function payment(batch: PaymentBatch, changes: Partial<Payment> = {}): Payment {
  const [first] = batch.payments
  if (!first) throw new Error('The batch is empty')
  return { ...first, ...changes }
}

/** A name that tries everything at once: markup, control characters, an emoji, right-to-left text, and 300 characters. */
export const HOSTILE =
  `</Nm><Nm>&amp; "R&D" ]]> <!--\u0000\u0008\u001b\r\n\t🧾\u202eمحمد\ud800 ${'é'.repeat(260)}`.padEnd(300, 'Ω')
