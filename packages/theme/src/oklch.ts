/**
 * A colour as the eye sees it: `lightness` from 0 to 1, `chroma` from 0 for a grey, `hue` in degrees. The same step of
 * lightness looks the same for every hue, which is not so in RGB or HSL.
 */
export type Oklch = { lightness: number; chroma: number; hue: number }

type Triple = [number, number, number]

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i

// Room for the rounding of the matrices, so that a colour at the edge of what a screen shows is not taken as outside.
const EDGE = 1e-5

/** The numbers of the matrices below are those of https://bottosson.github.io/posts/oklab/ */
export function toOklch(color: string): Oklch {
  const channels = HEX_COLOR.exec(color)?.slice(1)
  if (channels === undefined) throw new Error('toOklch takes 6-digit hex colours')
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    chroma: Math.hypot(a, b),
    hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
  }
}

/** Red, green and blue as amounts of light. They are outside 0 to 1 for a colour that a screen cannot show. */
function toLight({ lightness, chroma, hue }: Oklch): Triple {
  const angle = (hue * Math.PI) / 180
  const a = chroma * Math.cos(angle)
  const b = chroma * Math.sin(angle)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

function isShown(light: Triple): boolean {
  return light.every((value) => value >= -EDGE && value <= 1 + EDGE)
}

/**
 * The colour as 6-digit hex. Not every lightness exists with every chroma: a colour that a screen cannot show gets the
 * most chroma that it can have, because cutting its red, green or blue off instead would change its hue.
 */
export function fromOklch(color: Oklch): string {
  let light = toLight(color)
  if (!isShown(light)) {
    let shown = 0
    let hidden = color.chroma
    for (let round = 0; round < 20; round++) {
      const chroma = (shown + hidden) / 2
      if (isShown(toLight({ ...color, chroma }))) shown = chroma
      else hidden = chroma
    }
    light = toLight({ ...color, chroma: shown })
  }
  const channels = light.map((value) => {
    const inside = Math.min(1, Math.max(0, value))
    const channel = inside <= 0.0031308 ? inside * 12.92 : 1.055 * inside ** (1 / 2.4) - 0.055
    return Math.round(channel * 255)
      .toString(16)
      .padStart(2, '0')
  })
  return `#${channels.join('')}`
}
