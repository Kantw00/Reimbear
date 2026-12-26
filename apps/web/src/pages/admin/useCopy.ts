import { useToast } from '../../components/index.ts'

/** Gives the function that copies a text and tells whether it did. A browser refuses on a page without HTTPS. */
export function useCopy(): (text: string, messages: { done: string; failed: string }) => Promise<void> {
  const toast = useToast()
  return async (text, { done, failed }) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.show({ kind: 'success', message: done })
    } catch {
      toast.show({ kind: 'warning', message: failed })
    }
  }
}
