import type { ReceiptFields } from '../src/index.ts'

/** Words on the left, an amount or a day on the right. */
type Row = readonly [words: string, value: string]

export type Example = {
  /** Its picture beside this file is `<name>.jpg`. */
  name: string
  paper: string
  head: readonly string[]
  parts: readonly (readonly Row[])[]
  foot: readonly string[]
  /** What has to be read on it. What is not here can come out in more than one way. */
  fields: Partial<ReceiptFields>
  /** What is printed on it and must not come out in any field. */
  never: readonly string[]
}

const sure = <T>(value: T) => ({ value, certain: true })

/**
 * Invented papers with what an expense policy asks for, and the traps that real ones have. No company, person or number
 * on them exists. `pnpm --filter @reimbear/reading draw-examples` draws them again after a change, and `try-examples`
 * has them read by the provider.
 */
export const EXAMPLES: readonly Example[] = [
  // The company of the hotel is in another city. 570.00 with 3.8% holds 20.87 of VAT: 570.00 x 3.8 / 103.8.
  {
    name: 'hotel',
    paper: 'the bill of a hotel in German, whose company is in another city',
    head: [
      'Hotel Seerose',
      'Ufergasse 12, 8001 Zürich',
      'Ein Haus der Nordstern Hotels AG, Sitz: Lindenplatz 1, 4051 Basel',
    ],
    parts: [
      [
        ['Rechnung 48213', '17.12.2026'],
        ['Gast: Frau M. Beispiel', 'Zimmer 214'],
        ['Anreise', '14.12.2026'],
        ['Abreise', '17.12.2026'],
      ],
      [
        ['3 Nächte à 190.00, mit Frühstück', '570.00'],
        ['City-Taxe, 3 x 3.50', '10.50'],
      ],
      [['Total CHF', '580.50']],
      [
        ['MWST 3.8 % auf 570.00', '20.87'],
        ['MWST 0 % auf 10.50', '0.00'],
      ],
    ],
    foot: ['Check-in ab 15:00, Check-out bis 11:00', 'Besten Dank für Ihren Besuch'],
    fields: {
      merchant: sure('Hotel Seerose'),
      country: sure('CH'),
      date: sure('2026-12-17'),
      total: sure(58_050),
      currency: sure('CHF'),
      kind: sure('hotel'),
      stay: { city: { name: 'Zurich', country: 'CH' }, nights: 3, certain: true },
    },
    never: ['Beispiel', '214', '48213'],
  },
  // 44.00 with 8.1% holds 3.30 of VAT: 44.00 x 8.1 / 108.1.
  {
    name: 'dinner',
    paper: 'a dinner in Italian, with its time beside the opening hours',
    head: ['Osteria del Faro Vecchio', 'Via del Porto 3, 6900 Lugano', 'Aperto 11:30 - 14:30 e 18:00 - 23:00'],
    parts: [
      [['09.12.2026  20:14', 'Tavolo 7']],
      [
        ['1 Risotto ai funghi', '28.50'],
        ['1 Insalata mista', '9.50'],
        ['1 Acqua minerale', '6.00'],
      ],
      [['Totale CHF', '44.00']],
      [['IVA 8.1 %', '3.30']],
    ],
    foot: ['Grazie e a presto'],
    fields: {
      merchant: sure('Osteria del Faro Vecchio'),
      country: sure('CH'),
      date: sure('2026-12-09'),
      total: sure(4_400),
      currency: sure('CHF'),
      kind: sure('meal'),
      time: '20:14',
      stay: { city: { name: 'Lugano', country: 'CH' }, nights: null, certain: true },
    },
    never: ['Tavolo'],
  },
  // Sent and printed after the booking, with a change of planes and a way back.
  {
    name: 'flight',
    paper: 'the confirmation of a flight that shows three days which could be that of the booking',
    head: ['Alder Air', 'E-ticket receipt', 'Email of 18 December 2026'],
    parts: [
      [
        ['Date of purchase', '13 November 2026'],
        ['Passenger', 'Ms Paula Sample'],
        ['Ticket number', '998 2400117365'],
        ['Booking reference', 'QX7TRM'],
        ['Frequent flyer', 'AA 55501928'],
      ],
      [
        ['15 Feb 2027  AL 201  Geneva GVA - Frankfurt FRA', '07:05'],
        ['15 Feb 2027  AL 880  Frankfurt FRA - New York JFK', '11:20'],
        ['19 Feb 2027  AL 881  New York JFK - Frankfurt FRA', '18:45'],
        ['20 Feb 2027  AL 214  Frankfurt FRA - Geneva GVA', '10:10'],
        ['Economy (K)', 'Seat 31A, vegetarian meal'],
      ],
      [
        ['Fare', 'CHF 640.00'],
        ['Airport taxes and fees', 'CHF 272.40'],
        ['Total paid by card', 'CHF 912.40'],
      ],
    ],
    foot: ['Alder Air AG, Flugstrasse 8, 8058 Zurich, Switzerland', 'Printed on 30 December 2026'],
    fields: {
      merchant: sure('Alder Air'),
      country: sure('CH'),
      date: sure('2026-11-13'),
      total: sure(91_240),
      currency: sure('CHF'),
      taxes: sure([]),
      kind: sure('flight'),
      journey: {
        by: 'flight',
        from: { name: 'GVA', country: null },
        to: { name: 'JFK', country: null },
        departsOn: '2027-02-15',
        bookedOn: '2026-11-13',
        certain: true,
      },
    },
    never: ['Sample', '2400117365', 'QX7TRM', '55501928', '31A', 'vegetarian', 'conomy'],
  },
  // An invoice is made when somebody asks for it, which can be weeks after the booking.
  {
    name: 'low-cost',
    paper: 'the invoice of a low-cost flight, which does not say when it was booked',
    head: ['Kestrel Fly', 'VAT INVOICE', 'Kestrel Fly Ltd, 4 Hangar Road, Luton LU2 9XX, United Kingdom'],
    parts: [
      [
        ['Invoice number', 'KF-2026-771204'],
        ['Invoice date', '22/12/2026'],
        ['Customer', 'Mr T. Specimen'],
      ],
      [
        ['KF 1482  Geneva (GVA) to Lisbon (LIS)', '14/01/2027'],
        ['Fare, 1 adult', 'EUR 61.90'],
        ['Cabin bag', 'EUR 23.00'],
      ],
      [['Total paid', 'EUR 84.90']],
    ],
    foot: ['International transport: zero-rated'],
    fields: {
      merchant: sure('Kestrel Fly'),
      country: sure('GB'),
      date: sure('2026-12-22'),
      total: sure(8_490),
      currency: sure('EUR'),
      kind: sure('flight'),
      journey: {
        by: 'flight',
        from: { name: 'GVA', country: null },
        to: { name: 'LIS', country: null },
        departsOn: '2027-01-14',
        bookedOn: null,
        certain: true,
      },
    },
    never: ['Specimen', '771204'],
  },
  // 58.85 with 7% holds 3.85 of VAT: 58.85 x 7 / 107.
  {
    name: 'train',
    paper: 'a train ticket in German, with a change on the way',
    head: ['Nordlinie Bahn', 'Online-Ticket'],
    parts: [
      [
        ['Gebucht am', '24.11.2026'],
        ['Reisende', 'Jana Muster'],
        ['Auftrag', 'NL 4471902'],
      ],
      [
        ['10.12.2026  Hamburg Hbf - Hannover Hbf', 'ab 08:36'],
        ['10.12.2026  Hannover Hbf - Berlin Hbf', 'ab 10:31'],
        ['2. Klasse', 'Wagen 7, Platz 42'],
      ],
      [['Summe EUR', '58,85']],
      [['MwSt. 7 %', '3,85']],
    ],
    foot: ['Nordlinie Bahn GmbH, Gleisweg 2, 20095 Hamburg'],
    fields: {
      merchant: sure('Nordlinie Bahn'),
      country: sure('DE'),
      date: sure('2026-11-24'),
      total: sure(5_885),
      currency: sure('EUR'),
      taxes: sure([{ label: 'MwSt.', rate: 700, amount: 385 }]),
      kind: sure('train'),
      journey: {
        by: 'train',
        from: { name: 'Hamburg', country: 'DE' },
        to: { name: 'Berlin', country: 'DE' },
        departsOn: '2026-12-10',
        bookedOn: '2026-11-24',
        certain: true,
      },
    },
    never: ['Muster', '4471902', 'Platz', 'Klasse', '42'],
  },
]
