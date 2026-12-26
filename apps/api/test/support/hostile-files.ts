import { createHash } from 'node:crypto'
import sharp from 'sharp'

// Files as people send them, and as an attacker would. They are made at run time: none is kept in the repository.

/** Red, green and blue, from 0 to 1. */
type Colour = readonly [number, number, number]
const WHITE: Colour = [1, 1, 1]

export type PdfPage = {
  /** In points, 1/72 of an inch. */
  width: number
  height: number
  /** Covers the page. */
  colour?: Colour
  /** Covers its lower half, over `colour`. */
  lower?: Colour
  /** Covers the page too, as the content of a form field that someone filled in. */
  field?: Colour
}

/** A PDF with these pages. With a password, it says that it is encrypted and refuses to open without it. */
export function pdf(pages: readonly PdfPage[], options: { password?: string } = {}): Buffer {
  const objects: string[] = []
  /** Adds an object and returns the reference to it. */
  const add = (object: string) => `${objects.push(object)} 0 R`
  const stream = (entries: string, content: string) =>
    add(`<< ${entries} /Length ${content.length} >>\nstream\n${content}\nendstream`)

  const kids: string[] = []
  const fields: string[] = []
  // The list of pages comes after them, and its number is known: each page makes two objects, a field two more.
  const list = `${pages.reduce((total, { field }) => total + (field === undefined ? 2 : 4), 1)} 0 R`
  for (const { width, height, colour = WHITE, lower = colour, field } of pages) {
    const fill = (rgb: Colour, up = height) => `${rgb.join(' ')} rg 0 0 ${width} ${up} re f`
    const area = `[0 0 ${width} ${height}]`
    let annotations = ''
    if (field !== undefined) {
      const drawing = stream(`/Type /XObject /Subtype /Form /BBox ${area}`, fill(field))
      const entries = '/Type /Annot /Subtype /Widget /FT /Tx /T (total) /V (12.50) /F 4'
      const widget = add(`<< ${entries} /Rect ${area} /AP << /N ${drawing} >> >>`)
      fields.push(widget)
      annotations = `/Annots [${widget}]`
    }
    const content = stream('', `${fill(colour)} ${fill(lower, height / 2)}`)
    kids.push(add(`<< /Type /Page /Parent ${list} /MediaBox ${area} /Contents ${content} ${annotations} >>`))
  }
  add(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`)
  const root = add(`<< /Type /Catalog /Pages ${list} /AcroForm << /Fields [${fields.join(' ')}] >> >>`)
  const locked = options.password === undefined ? '' : `/Encrypt ${add(encryption(options.password))} /ID [<00> <00>]`

  let file = '%PDF-1.7\n'
  const offsets: number[] = []
  for (const [index, object] of objects.entries()) {
    offsets.push(file.length)
    file += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}`
  file += `trailer\n<< /Size ${objects.length + 1} /Root ${root} ${locked} >>\nstartxref\n${file.lastIndexOf('xref\n0 ')}\n%%EOF\n`
  return Buffer.from(file, 'latin1')
}

/** The encryption dictionary for AES-256 of ISO 32000: a reader compares the password with the hash in `/U`. */
function encryption(password: string): string {
  const salts = Buffer.alloc(16, 7)
  const hash = createHash('sha256').update(password).update(salts.subarray(0, 8)).digest()
  const check = Buffer.concat([hash, salts]).toString('hex')
  const key = Buffer.alloc(32, 7).toString('hex')
  const filter = '/CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF'
  const permissions = Buffer.alloc(16, 7).toString('hex')
  return `<< /Filter /Standard /V 5 /R 5 /Length 256 /P -4 ${filter} /U <${check}> /O <${check}> /UE <${key}> /OE <${key}> /Perms <${permissions}> >>`
}

/**
 * A photo as a phone writes it: taken upright, stored lying on its side with a note that says so, and with the place
 * where it was taken. Shown upright it is 200 pixels wide and 400 high, red above and blue below.
 */
export async function photoWithPlace(): Promise<Buffer> {
  const half = { width: 200, height: 200, channels: 3 as const }
  const blue = await sharp({ create: { ...half, background: '#0000ff' } })
    .png()
    .toBuffer()
  return await sharp({ create: { ...half, width: 400, background: '#ff0000' } })
    .composite([{ input: blue, left: 200, top: 0 }])
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '46/1 31/1 0/1' } })
    .jpeg({ quality: 95 })
    .toBuffer()
}

/** An image of one colour: a file of a few kilobytes can ask for a very large picture. */
export async function plainPng(width: number, height: number): Promise<Buffer> {
  return await sharp({ create: { width, height, channels: 3, background: '#ffffff' }, limitInputPixels: false })
    .png()
    .toBuffer()
}

/** A JPEG that stops in the middle, as after an upload that was cut. */
export async function truncatedJpeg(): Promise<Buffer> {
  const noise = { type: 'gaussian' as const, mean: 128, sigma: 30 }
  const whole = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#808080', noise } })
    .jpeg()
    .toBuffer()
  return whole.subarray(0, whole.length / 2)
}

export const HTML = Buffer.from('<!doctype html><script>alert(document.domain)</script>')

/** Starts as a PNG does, and is a page of HTML. */
export const HTML_AS_PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), HTML])

/** As large as an upload may be, and nothing in it. */
export const ZEROS = Buffer.alloc(20_000_000)
