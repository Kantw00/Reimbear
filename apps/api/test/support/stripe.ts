import sharp from 'sharp'

/** The colour of the top edge of a picture, as three bytes. The browser tests know their receipts by it. */
export async function topColour(picture: Buffer): Promise<readonly [red: number, green: number, blue: number]> {
  const { width, height } = await sharp(picture).metadata()
  const box = { left: Math.floor(width / 4), top: 0, width: Math.ceil(width / 2), height: Math.ceil(height / 100) }
  // The statistics are those of a whole picture, whatever else was asked for.
  const { channels } = await sharp(await sharp(picture).extract(box).png().toBuffer()).stats()
  const [red = 0, green = 0, blue = 0] = channels.map(({ mean }) => mean)
  return [red, green, blue]
}
