/** Colours that look random and are the same in every run (the generator is mulberry32). */
export function seededColors(count: number, seed = 20_251): string[] {
  let state = seed
  return Array.from({ length: count }, () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return `#${((mixed ^ (mixed >>> 14)) >>> 8).toString(16).padStart(6, '0')}`
  })
}

/** The colour that `color-mix(in srgb, a share%, b)` gives for two opaque colours, as a screen shows it. */
export function mixed(a: string, share: number, b: string): string {
  const channel = (color: string, start: number) => Number.parseInt(color.slice(start, start + 2), 16)
  const channels = [1, 3, 5].map((start) => (channel(a, start) * share + channel(b, start) * (100 - share)) / 100)
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`
}
