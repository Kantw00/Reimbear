import sharp from 'sharp'

const RADIUS = 24
const LINE = { width: 2, colour: '#d9cfc3' }

/**
 * A picture of the app for a page of text: with round corners and a thin line around it, so that it does not run into
 * the page, and with 256 colours at most, which is a third of the bytes.
 */
export async function framedPng(picture: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(picture).metadata()
  const shape = (style: string) => {
    const inset = LINE.width / 2
    const size = `x="${inset}" y="${inset}" width="${width - LINE.width}" height="${height - LINE.width}"`
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <rect ${size} rx="${RADIUS}" ${style}/></svg>`,
    )
  }
  const framed = await sharp(picture)
    .ensureAlpha()
    .composite([
      { input: shape('fill="#fff"'), blend: 'dest-in' },
      { input: shape(`fill="none" stroke="${LINE.colour}" stroke-width="${LINE.width}"`) },
    ])
    .png()
    .toBuffer()
  return sharp(framed).png({ palette: true, colours: 256, effort: 10, dither: 0.5 }).toBuffer()
}
