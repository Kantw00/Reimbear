/** The words about an account that someone confirms or refuses, which has an IBAN or other numbers. */
export const wordsFor = (national: object | null) =>
  national === null ? 'accounting.payment.confirm' : 'accounting.payment.confirm.national'
