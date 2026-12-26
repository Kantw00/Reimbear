// The reports of the approved accounting board, as sample rows. Titles and names are what people typed, so they are
// not translated; amounts are as the server will format them.
export type SampleReport = {
  id: string
  title: string
  employee: string
  status: 'reviewing' | 'ready' | 'missingReceipt'
  amount: string
}

export const SAMPLE_REPORTS: SampleReport[] = [
  { id: 'zurich', title: 'Zurich client visit', employee: 'Luc Morel', status: 'reviewing', amount: '371.50' },
  { id: 'geneva', title: 'Geneva trade fair', employee: 'Anna Rossi', status: 'ready', amount: '912.75' },
  { id: 'lunch', title: 'Customer lunch', employee: 'Jonas Weber', status: 'missingReceipt', amount: '128.40' },
  { id: 'office', title: 'Office supplies', employee: 'Mia Keller', status: 'ready', amount: '64.00' },
]

export const SAMPLE_TOTAL = '1’476.65'
