import type { ColorTokens } from './tokens.ts'

// The web app makes two grounds from the colours of a theme, with `color-mix(in srgb, …)` in its style sheets. The
// shares are the same here, so that a company gets colours that can be read on these grounds too.
const ACCENT_GROUND_SHARE = 0.14
const POINTED_BUTTON_SHARE = 0.84

/** The ground of information: `--rb-accent-background`. */
export function accentGround({ link, background }: Pick<ColorTokens, 'link' | 'background'>): string {
  return blend(link, ACCENT_GROUND_SHARE, background)
}

/** The main button under the pointer. */
export function pointedButton({ primary, background }: Pick<ColorTokens, 'primary' | 'background'>): string {
  return blend(primary, POINTED_BUTTON_SHARE, background)
}

/** What `color-mix(in srgb, …)` gives for two opaque 6-digit hex colours. `share` is that of the first, from 0 to 1. */
function blend(color: string, share: number, other: string): string {
  const channels = [1, 3, 5].map((start) => {
    const [first, second] = [color, other].map((hex) => Number.parseInt(hex.slice(start, start + 2), 16))
    return Math.round((first ?? 0) * share + (second ?? 0) * (1 - share))
  })
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}
