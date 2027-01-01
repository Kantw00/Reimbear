import type { TaxMode } from '@reimbear/core'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { useToast } from '../../../components/index.ts'
import type { Draft } from './useDraft.ts'

const REFUSAL = 'TAXES_IN_WRONG_PLACE'

/**
 * While the form is open, the company can change how it writes down the taxes at home. The server then refuses them, or
 * takes another change and misses lines that the form has no place for. The settings are read again, so that the form
 * asks in the new way and keeps the rest of what was typed. It is then saved like after any other change, and a message
 * says why it looks different.
 *
 * Gives the way to read them again for whoever sends what is saved already, and learns only then that a rate is missing.
 */
export function useWayOfTaxes(
  { state, code, expense }: Pick<Draft, 'state' | 'code' | 'expense'>,
  taxMode: TaxMode,
  readAgain: () => Promise<void>,
): () => Promise<void> {
  const toast = useToast()
  const errorText = useErrorText()
  /** The way of the form that did not fit. Asked once for each, or a refusal for another reason would go on. */
  const refused = useRef<TaxMode | null>(null)

  const isRefused = state === 'failed' && code === REFUSAL
  // As printed, the server writes the line itself and never misses it.
  const isWithoutPlace = state === 'saved' && taxMode === 'printed' && expense?.missing.includes('lines') === true
  const fits = !isRefused && !isWithoutPlace

  const readWay = () => {
    refused.current = taxMode
    return readAgain()
  }
  const onRefusal = useEffectEvent(() => {
    if (refused.current !== taxMode) void readWay()
  })
  useEffect(() => {
    if (!fits) onRefusal()
  }, [fits])

  const onOtherWay = useEffectEvent(() => toast.show({ kind: 'warning', message: errorText(REFUSAL) }))
  useEffect(() => {
    if (refused.current !== null && refused.current !== taxMode) onOtherWay()
  }, [taxMode])

  return readWay
}
