// The shapes of the logo, on its grid: the bear is drawn between x = 9.5 and 110.5, y = 11.5 and 109.

/** An ellipse as part of a path, so that it can be cut out of another shape. */
export function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`
}

/** The head. Its lower edge is torn like a receipt: five teeth, always whole. */
export const HEAD =
  'M14 62C14 35 33 20 60 20S106 35 106 62V109L96.8 98L87.6 109L78.4 98L69.2 109L60 98L50.8 109L41.6 98L32.4 109L23.2 98L14 109Z'

export const EYES = ellipse(39, 57, 5, 5) + ellipse(81, 57, 5, 5)
export const MUZZLE = ellipse(60, 75, 21, 15.5)

/** The mouth of the logo, under the nose. */
export const MOUTH = 'M60 73V79M51 79.5Q55.5 84 60 79Q64.5 84 69 79.5'
