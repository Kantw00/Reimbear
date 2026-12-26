type Named = { merchant: string | null; merchantLatin: string | null }

/** A merchant with both of its names, the one in Latin letters first: not everyone reads the script of the receipt. */
export function merchantOf({ merchant, merchantLatin }: Named): string | null {
  if (merchantLatin === null || merchantLatin === merchant) return merchant
  return merchant === null ? merchantLatin : `${merchantLatin} (${merchant})`
}
