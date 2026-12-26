import { useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import type { Company } from './company.ts'

/** Saves another company, and tells it with a message. Gives the code of a refusal, or null when all is saved. */
export type Save = (after: Company, message: string) => Promise<string | null>

export type FormProps = {
  company: Company
  onSave: Save
  /** Called when the person gives up, and once all is saved. */
  onClose: () => void
}

/** What a form needs to save: whether it is on its way, and what the server said. */
export function useSaving({ onSave, onClose }: Pick<FormProps, 'onSave' | 'onClose'>) {
  const errorText = useErrorText()
  const [saving, setSaving] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function save(after: Company, message: string) {
    setSaving(true)
    setCode(null)
    const refusal = await onSave(after, message)
    setSaving(false)
    setCode(refusal)
    if (refusal === null) onClose()
  }

  return { saving, code, refusal: code === null ? undefined : errorText(code), forget: () => setCode(null), save }
}
