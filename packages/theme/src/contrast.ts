const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i

/** The relative luminance of a colour, from 0 for black to 1 for white, as WCAG 2 defines it. */
function luminance(color: string): number {
  const channels = HEX_COLOR.exec(color)?.slice(1)
  if (channels === undefined) throw new Error('contrast takes 6-digit hex colours')
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** The WCAG 2 contrast ratio of two 6-digit hex colours, from 1 for the same colour to 21 for black on white. */
export function contrast(a: string, b: string): number {
  const luminances = [luminance(a), luminance(b)]
  return (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05)
}
