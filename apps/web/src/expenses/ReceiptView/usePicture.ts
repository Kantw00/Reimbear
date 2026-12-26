import { useEffect, useState } from 'react'
import { pagePicture } from './receiptFiles.ts'

/** What to draw: a page that the server made, or a photo that is on this device. */
export type PictureSource = { id: string; page: number } | File

type Picture = { url: string | null; code: string | null }

const NOTHING: Picture = { url: null, code: null }

/**
 * Brings a picture into memory and gives its `blob:` address, or the code that says why it did not come. The address
 * is released as soon as another picture, or none, takes its place: the bytes of a receipt stay no longer than it is
 * looked at.
 */
export function usePicture(source: PictureSource | null): Picture & { retry: () => void } {
  const [picture, setPicture] = useState(NOTHING)
  const [attempt, setAttempt] = useState(0)
  const file = source instanceof File ? source : null
  const { id, page } = source === null || source instanceof File ? { id: null, page: 0 } : source

  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt asks again for the same picture
  useEffect(() => {
    let url: string | null = null
    let hasLeft = false

    const show = (blob: Blob) => {
      url = URL.createObjectURL(blob)
      setPicture({ url, code: null })
    }
    if (file) show(file)
    else if (id !== null) {
      void pagePicture(id, page).then((answer) => {
        if (hasLeft) return
        if (typeof answer === 'string') setPicture({ url: null, code: answer })
        else show(answer)
      })
    }
    return () => {
      hasLeft = true
      if (url !== null) URL.revokeObjectURL(url)
      setPicture(NOTHING)
    }
  }, [file, id, page, attempt])

  return { ...picture, retry: () => setAttempt((count) => count + 1) }
}
