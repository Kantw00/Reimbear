import type { Meal, TravelsBy } from '@reimbear/core'

/**
 * One image of a receipt: a photo, or a page of a PDF. The server makes it itself, in the isolated process that opens
 * the files of employees, and leaves out their metadata. This package never sees the file, and sends the image as it
 * is.
 */
export type ReceiptImage = {
  bytes: Uint8Array
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
}

/** A value read on a receipt. When it is not certain, the employee is asked to look at it. */
export type Field<T> = { value: T | null; certain: boolean }

/**
 * One tax that the receipt prints, whatever its name: VAT, the sales tax of a city, GST. The rate is in hundredths of a
 * percent, and `null` when it is not printed or is finer than that.
 */
export type Tax = { label: string; rate: number | null; amount: number }

/**
 * The kinds of expense that the AI chooses from. The list is the same for every company, so that the names of its own
 * categories stay on the server, which finds the category from the kind.
 */
export const EXPENSE_KINDS = [
  'meal',
  'hotel',
  'train',
  'flight',
  'taxi',
  'public-transport',
  'fuel',
  'parking',
  'toll',
  'car-rental',
  'office',
  'phone',
  'software',
  'training',
  'entertainment',
  'gift',
  'fee',
  'other',
] as const

export type ExpenseKind = (typeof EXPENSE_KINDS)[number]

/**
 * A city as it was read: its name in English with the ISO 3166-1 code of its country, or the three letters of an airport,
 * which have no country beside them.
 */
export type ReadPlace = { name: string; country: string | null }

/** Where the hotel or the restaurant stands, and the nights that a lodging is paid for. */
export type Stay = { city: ReadPlace | null; nights: number | null; certain: boolean }

/** The way out of a journey by plane or by train. The days are `YYYY-MM-DD`. */
export type Journey = {
  by: TravelsBy
  from: ReadPlace | null
  /** The destination, and not a place where one only changes. */
  to: ReadPlace | null
  departsOn: string | null
  /** Only a day that the document calls that of the booking. That of an invoice can be weeks later. */
  bookedOn: string | null
  certain: boolean
}

/**
 * What was read on a receipt, from any country. Amounts are in the smallest unit of the currency: yen, cents, or
 * thousandths of a dinar.
 *
 * Every text here was written by whoever made the receipt. Show it as plain text: never run it, make a link of it or
 * render it as HTML, and never write it to a file for a spreadsheet without `spreadsheetText` of `@reimbear/core`, since
 * a name that starts with `=` is a formula there.
 */
export type ReceiptFields = {
  /** As printed, in its own script. */
  merchant: Field<string>
  /** The merchant in Latin letters, when it is printed in another script. */
  merchantLatin: string | null
  /** Where the purchase was made: the ISO 3166-1 code of any country. */
  country: Field<string>
  /** `YYYY-MM-DD`, in the Gregorian calendar. */
  date: Field<string>
  /** The date as printed, for the person to compare: it can be in another order or in another calendar. */
  datePrinted: string | null
  /**
   * The month and the day, `MM-DD` in the Gregorian calendar, of a receipt that prints no year. It is there only then:
   * `date` has no value, and whoever knows when the receipt arrived can complete it.
   */
  monthDay?: string
  /** What was paid, taxes and tip included. */
  total: Field<number>
  /** Any ISO 4217 code. */
  currency: Field<string>
  /** Empty when the receipt prints no tax. */
  taxes: Field<readonly Tax[]>
  /** A service charge or a gratuity, printed or written by hand. Zero when the receipt shows none. */
  tip: Field<number>
  kind: Field<ExpenseKind>
  /** The ISO 639-1 code of the main language. */
  language: string | null
  /** The time of the purchase, `HH:MM`. It is there only when one is printed. */
  time?: string
  /** It is there only when a city or a number of nights was read. */
  stay?: Stay
  /** It is there only for a plane or a train ticket. */
  journey?: Journey
}

/** A fact that a receipt told. When it is not certain, the person is asked to look at it. */
export type ReadFact<T> = { value: T; certain: boolean }

/**
 * A city that was recognised has its number in the list of cities. Any other is the text that was read, with the code of
 * the country that it was read for, if there was one: many cities have the same name.
 */
export type ReadCity = { name: string; id: number | null; country?: string }

/**
 * What the server makes of the time, the stay and the journey: what an expense can say for the policy of the company, by
 * the names that an expense has for it. Only what was read is there.
 */
export type ReadFacts = {
  meal?: ReadFact<Meal>
  nights?: ReadFact<number>
  city?: ReadFact<ReadCity>
  travelsBy?: ReadFact<TravelsBy>
  fromCity?: ReadFact<ReadCity>
  toCity?: ReadFact<ReadCity>
  bookedOn?: ReadFact<string>
  departsOn?: ReadFact<string>
}

/** What the server keeps of a reading, and proposes. */
export type KeptReading = Omit<ReceiptFields, 'time' | 'stay' | 'journey'> & {
  /** The category of the company that the kind stands for. */
  categoryId?: string | null
  /** A reading from before there were policies has none. */
  facts?: ReadFacts
}

export type FailureReason =
  /** The provider does not know the key, or the key may not use the model. */
  | 'key-refused'
  /** The company's account with the provider has no credit left, or reached its spending limit. */
  | 'no-credit'
  /** Too many requests at the moment. */
  | 'busy'
  /** The provider cannot be reached, is out of order or takes too long. */
  | 'provider-down'
  /** There is no image, there are more than five, or one is over the size limit. */
  | 'too-large'
  /** The images show something else, or the bytes of one are not those of an image of its type. */
  | 'not-a-receipt'
  /** The provider will not read these images: it cannot open them, or its safety rules forbid it. */
  | 'declined'
  /** The answer is cut, or lacks what makes an expense: the merchant, the day, the currency and the total. */
  | 'unreadable-answer'

/** The tokens that the provider bills for a reading. */
export type Usage = { inputTokens: number; outputTokens: number }

/**
 * A failure has a `usage` when the provider answered and bills the answer: a receipt that it refuses halfway or that
 * nobody can read costs as much as another. It is null when nobody knows: the request may have arrived, and no complete
 * answer came back. Without one, nothing was billed.
 */
export type ReadResult =
  { ok: true; fields: ReceiptFields; usage: Usage } | { ok: false; reason: FailureReason; usage?: Usage | null }

export type KeyCheck = { ok: true } | { ok: false; reason: 'key-refused' | 'no-credit' | 'provider-down' }

/** What a reading is checked with on the server: the day of today, `YYYY-MM-DD`. It is not sent to the provider. */
export type ReadingHints = { today: string; signal?: AbortSignal }

/** An AI provider that reads receipts. */
export type ReceiptReader = {
  name: string
  /**
   * Reads one receipt from one to five images, in the order of its pages, with one request at most: whoever calls it
   * again decides whether the budget allows another. Throws only when `signal` aborts, with its
   * reason, or when `today` is not a date. All else is a `ReadResult`.
   */
  read(images: readonly ReceiptImage[], hints: ReadingHints): Promise<ReadResult>
  checkKey(): Promise<KeyCheck>
}
