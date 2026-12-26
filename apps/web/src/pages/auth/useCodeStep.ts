import { useState } from 'react'
import { type Refusal, refusalOf } from './refusals.ts'

/** Sends a code. It answers with the error of the request, or does what follows when there is none. */
export type SendCode = (code: string) => Promise<unknown>

/** A code that is typed and sent. One that is refused stays on the screen. */
export function useCodeStep(send: SendCode) {
  const [code, setCode] = useState('')
  const [checking, setChecking] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [refused, setRefused] = useState(0)

  async function submit(sent: string) {
    if (checking) return
    setChecking(true)
    setRefusal(null)
    const error = await send(sent)
    setChecking(false)
    if (!error) return
    setRefusal(refusalOf(error))
    setRefused((count) => count + 1)
  }

  return {
    code,
    setCode,
    checking,
    refusal,
    /** How many times a code was refused. */
    refused,
    submit,
  }
}
