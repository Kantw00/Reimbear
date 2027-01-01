import type { CSSProperties } from 'react'

/**
 * Tells a large sum how many characters it has, so that the style makes it as small as its box needs: an amount in
 * rupiah has twice as many as one in euros, and is never broken over two lines.
 */
export const fitted = (text: string): CSSProperties => ({ '--characters': text.length }) as CSSProperties
