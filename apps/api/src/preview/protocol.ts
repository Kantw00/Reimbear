import type { Readable, Writable } from 'node:stream'

// What the application, the preview service and the child that opens a file say to one another. It is the same on the
// socket and on the standard input and output of the child: frames of a length on 4 bytes, big endian, and as many
// bytes. A request is two frames, the job in JSON and the file. An answer is one frame of JSON, then one per page.

export type AcceptedType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'

export type RenderJob =
  | { kind: 'receipt'; mediaType: AcceptedType }
  | { kind: 'image'; mediaType: AcceptedType; maxWidth: number; maxHeight: number }

/** All are about the file, except `away`: nobody could open it, and it may well be a good one. */
const REASONS = ['damaged', 'too-many-pixels', 'password', 'timeout', 'crashed', 'away'] as const

export type Rendered =
  | { ok: true; pages: { bytes: Buffer; width: number; height: number }[]; pageCount: number }
  | { ok: false; reason: (typeof REASONS)[number] }

/** Pages of a receipt that are drawn. The others are only counted. A page that is very tall is cut into several. */
export const MAX_PAGES = 20

/** The long side of a page of a receipt, in pixels. */
export const MAX_LONG_SIDE = 2_000

/** The most that one page may weigh. The child refuses a file with a heavier one, and so does whoever reads it. */
export const MAX_PAGE_BYTES = 5 * 1024 * 1024
const MAX_JSON_BYTES = 1024

/** More than the largest upload, which is refused long before it gets here. It only bounds what is read. */
const MAX_FILE_BYTES = 25 * 1024 * 1024

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')

/** The brands that name a HEIF image, among them the photos of an iPhone. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'])

/** Tells a file by its first bytes: 12 are enough. What its name or its sender say of it decides nothing. */
export function sniffType(head: Uint8Array): AcceptedType | 'heic' | null {
  const bytes = Buffer.from(head.buffer, head.byteOffset, Math.min(head.byteLength, 12))
  const text = (start: number, end: number) => bytes.toString('latin1', start, end)
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp'
  if (text(0, 5) === '%PDF-') return 'application/pdf'
  if (text(4, 8) === 'ftyp' && HEIC_BRANDS.has(text(8, 12))) return 'heic'
  return null
}

export type FrameReader = {
  /** The next frame. It rejects when the frame is longer than `limit`, before reading it, and when the stream ends. */
  read(limit: number): Promise<Buffer>
  /** Settles when the other side hangs up. Nothing can be read after this call. */
  hungUp(): Promise<void>
}

export function frameReader(stream: Readable): FrameReader {
  const chunks: AsyncIterator<Buffer> = stream[Symbol.asyncIterator]()
  let held: Buffer = Buffer.alloc(0)

  async function take(length: number): Promise<Buffer> {
    const parts = [held]
    let size = held.length
    while (size < length) {
      const next = await chunks.next()
      if (next.done) throw new Error('The stream ended inside a frame')
      parts.push(next.value)
      size += next.value.length
    }
    const bytes = Buffer.concat(parts, size)
    held = bytes.subarray(length)
    return bytes.subarray(0, length)
  }

  return {
    async read(limit) {
      const length = (await take(4)).readUInt32BE()
      if (length > limit) throw new Error('A frame is longer than allowed')
      return await take(length)
    },
    async hungUp() {
      // Nobody sends anything after a request, so whatever comes next, the exchange is over.
      await chunks.next().catch(() => {})
    },
  }
}

function writeFrame(stream: Writable, bytes: Buffer): void {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  stream.write(length)
  stream.write(bytes)
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value))

export function writeJob(stream: Writable, job: RenderJob, bytes: Buffer): void {
  writeFrame(stream, json(job))
  writeFrame(stream, bytes)
}

/** Reads a request. Requests come from our own code, so the job is taken as it is. */
export async function readJob(reader: FrameReader): Promise<{ job: RenderJob; bytes: Buffer }> {
  const job = JSON.parse((await reader.read(MAX_JSON_BYTES)).toString()) as RenderJob
  return { job, bytes: await reader.read(MAX_FILE_BYTES) }
}

export function writeAnswer(stream: Writable, rendered: Rendered): void {
  if (!rendered.ok) {
    writeFrame(stream, json(rendered))
    return
  }
  writeFrame(stream, json({ ok: true, pageCount: rendered.pageCount, pages: rendered.pages.length }))
  for (const page of rendered.pages) writeFrame(stream, page.bytes)
}

/**
 * Reads an answer, and rejects when it is not what the job asked for. Whoever writes it has opened a file that may
 * have taken it over, so nothing in it is believed: the size of a page is read from the page itself.
 */
export async function readAnswer(reader: FrameReader, job: RenderJob): Promise<Rendered> {
  const answer = JSON.parse((await reader.read(MAX_JSON_BYTES)).toString()) as Record<string, unknown>
  if (answer.ok !== true) {
    const reason = REASONS.find((known) => known === answer.reason)
    if (reason === undefined) throw new Error('The answer gives no known reason')
    return { ok: false, reason }
  }

  const { pageCount } = answer
  if (typeof pageCount !== 'number' || !Number.isInteger(pageCount) || pageCount < 1 || pageCount > 0x7fffffff) {
    throw new Error('The answer has no page count')
  }
  const expected = job.kind === 'receipt' ? Math.min(pageCount, MAX_PAGES) : 1
  if (answer.pages !== expected) throw new Error('The answer has another number of pages')

  const [maxWidth, maxHeight] = job.kind === 'receipt' ? [MAX_LONG_SIDE, MAX_LONG_SIDE] : [job.maxWidth, job.maxHeight]
  const pages: { bytes: Buffer; width: number; height: number }[] = []
  while (pages.length < expected) {
    const bytes = await reader.read(MAX_PAGE_BYTES)
    const size = job.kind === 'receipt' ? webpSize(bytes) : pngSize(bytes)
    if (size === null || size.width < 1 || size.height < 1 || size.width > maxWidth || size.height > maxHeight) {
      throw new Error('A page is not an image of the size asked for')
    }
    pages.push({ bytes, ...size })
  }
  return { ok: true, pages, pageCount }
}

type Size = { width: number; height: number }

/**
 * The size of a WebP of the simple kind, one lossy image and nothing else, which is what the worker writes. The
 * extended kind, which can hold metadata and animations, is not recognised. See RFC 9649, section 2.5, and RFC 6386,
 * section 9.1.
 */
function webpSize(bytes: Buffer): Size | null {
  if (bytes.length < 30 || sniffType(bytes) !== 'image/webp') return null
  if (bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('latin1', 12, 16) !== 'VP8 ') return null
  if (bytes.toString('hex', 23, 26) !== '9d012a') return null
  // The two highest bits ask for a larger display, which no decoder of WebP does.
  return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
}

/** The size of a PNG, from the header that it must start with. */
function pngSize(bytes: Buffer): Size | null {
  if (bytes.length < 33 || sniffType(bytes) !== 'image/png' || bytes.toString('latin1', 12, 16) !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}
