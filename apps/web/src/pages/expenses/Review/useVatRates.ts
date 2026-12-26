import { useRef, useState } from 'react'
import { api } from '../../../api/client.ts'

/** The VAT rates of the days of the page, each asked for once, when a rate is about to be changed. */
export function useVatRates() {
  const [rates, setRates] = useState<ReadonlyMap<string, readonly number[]>>(new Map())
  const asked = useRef(new Set<string>())

  async function askRates(day: string | null) {
    if (day === null || asked.current.has(day)) return
    asked.current.add(day)
    const { data } = await api.GET('/api/vat-rates', { params: { query: { day } } })
    if (!data) {
      // The rate that is there and "No VAT" can still be chosen. The next time the field opens, it asks again.
      asked.current.delete(day)
      return
    }
    const { country, own } = data
    const known = [...(country ? [country.standard, ...country.reduced] : []), ...own.map(({ rate }) => rate)]
    setRates((now) => new Map([...now, [day, known]]))
  }

  return {
    ratesOf: (day: string | null) => (day === null ? undefined : rates.get(day)),
    askRates: (day: string | null) => void askRates(day),
  }
}
