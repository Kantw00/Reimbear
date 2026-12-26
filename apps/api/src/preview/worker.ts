import { pathToFileURL } from 'node:url'
import type * as Pdfium from '@hyzyla/pdfium'
import type * as Sharp from 'sharp'
import {
  type AcceptedType,
  frameReader,
  MAX_LONG_SIDE,
  MAX_PAGE_BYTES,
  MAX_PAGES,
  type Rendered,
  type RenderJob,
  readJob,
  sniffType,
  writeAnswer,
} from './protocol.ts'

// The program of the child that opens one file, and is then killed. The file may have been made to take over the code
// that reads it, so this process has nothing worth taking: see `spawnWorker`, which starts it.

const MAX_INPUT_PIXELS = 50_000_000

/** The one loader of libvips that each type needs. A PDF is drawn by PDFium, so it needs none. */
const LOADERS: Record<AcceptedType, string | null> = {
  'image/jpeg': 'VipsForeignLoadJpegBuffer',
  'image/png': 'VipsForeignLoadPngBuffer',
  'image/webp': 'VipsForeignLoadWebpBuffer',
  'application/pdf': null,
}

/** No photo, no sheet of paper and no screen of a phone is taller than this for its width. */
const TALL = 2.5

/** In how many parts a tall page is cut at most, which is how many images of a receipt are read. */
const MOST_PARTS = 5

/** The rows of pixels that two parts share, so that each line of text is whole in one of them. */
const SHARED_ROWS = 120

/** Wide enough to read a page that was made for the screen of a computer. */
const PART_WIDTH = 1_400

/** The most pixels that a point of a PDF needs, which is what a sheet of A4 gets. */
const PIXELS_PER_POINT = 2.4

type Page = { bytes: Buffer; width: number; height: number }

/** A page drawn at this size, and the parts of it: they are equally tall, and each starts at one of `tops`. */
type Cuts = { width: number; height: number; tops: number[]; partHeight: number }

// Looking a package up by its name reads folders that this process may not read, so it is told where the two are.
const [sharpEntry = '', pdfiumEntry = ''] = process.argv.slice(2)
const { job, bytes } = await readJob(frameReader(process.stdin))

const { default: sharp } = (await import(pathToFileURL(sharpEntry).href)) as typeof Sharp
sharp.cache(false)
sharp.concurrency(1)
sharp.block({ operation: ['VipsForeignLoad'] })
const loader = LOADERS[job.mediaType]
if (loader !== null) sharp.unblock({ operation: [loader] })

/** Writes a page in the form its use asks for. Neither keeps any metadata. */
async function write(image: Sharp.Sharp, { kind }: RenderJob): Promise<Page> {
  // Transparency is replaced by white: black text on nothing could not be read on a dark screen.
  const written = kind === 'receipt' ? image.flatten({ background: '#ffffff' }).webp() : image.png()
  const { data, info } = await written.toBuffer({ resolveWithObject: true })
  return { bytes: data, width: info.width, height: info.height }
}

function box(job: RenderJob): { width: number; height: number } {
  return job.kind === 'receipt'
    ? { width: MAX_LONG_SIDE, height: MAX_LONG_SIDE }
    : { width: job.maxWidth, height: job.maxHeight }
}

/**
 * Where to cut a page that is so tall that its text would be too small to read in one piece, such as the page of an
 * order on the internet that was kept whole. Null for any other. `natural` is the scale at which nothing is lost, and
 * `most` how many parts there may be.
 */
function cutsOf(width: number, height: number, natural: number, most = MOST_PARTS): Cuts | null {
  const wanted = Math.min(natural, PART_WIDTH / width)
  const isReadableWhole = height <= width * TALL || MAX_LONG_SIDE / height >= wanted * 0.75
  if (job.kind !== 'receipt' || isReadableWhole || most < 2) return null

  const step = MAX_LONG_SIDE - SHARED_ROWS
  const scale = Math.min(wanted, (most * step + SHARED_ROWS) / height)
  const drawn = { width: Math.max(1, Math.round(width * scale)), height: Math.floor(height * scale) }
  const count = Math.ceil((drawn.height - SHARED_ROWS) / step)
  const partHeight = Math.ceil((drawn.height + (count - 1) * SHARED_ROWS) / count)
  const tops = Array.from({ length: count }, (_, index) =>
    Math.min(index * (partHeight - SHARED_ROWS), drawn.height - partHeight),
  )
  return { ...drawn, tops, partHeight }
}

/** Writes the parts of a page that was drawn whole, from top to bottom. */
async function writeParts(data: Uint8Array, channels: Sharp.Channels, cuts: Cuts): Promise<Page[]> {
  const { width, height, tops, partHeight } = cuts
  const pages: Page[] = []
  for (const top of tops) {
    const part = sharp(data, { raw: { width, height, channels } }).extract({ left: 0, top, width, height: partHeight })
    pages.push(await write(part, job))
  }
  return pages
}

async function openImage(): Promise<Rendered> {
  const options = { sequentialRead: true, failOn: 'error' } as const
  const header = await sharp(bytes, { ...options, limitInputPixels: false }).metadata()
  if (header.width * header.height > MAX_INPUT_PIXELS) return { ok: false, reason: 'too-many-pixels' }
  const image = sharp(bytes, { ...options, limitInputPixels: MAX_INPUT_PIXELS }).autoOrient()
  const cuts = cutsOf(header.autoOrient.width, header.autoOrient.height, 1)
  if (cuts === null) {
    const whole = image.resize({ ...box(job), fit: 'inside', withoutEnlargement: true })
    return { ok: true, pages: [await write(whole, job)], pageCount: 1 }
  }
  const { width, height } = cuts
  const { data, info } = await image.resize({ width, height, fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  return { ok: true, pages: await writeParts(data, info.channels, cuts), pageCount: cuts.tops.length }
}

async function openPdf({ PDFiumLibrary }: typeof Pdfium): Promise<Rendered> {
  const library = await PDFiumLibrary.init()
  let document: Pdfium.PDFiumDocument
  try {
    document = await library.loadDocument(bytes)
  } catch (error) {
    // The library has no code for it.
    const locked = error instanceof Error && error.message.startsWith('Password required')
    return { ok: false, reason: locked ? 'password' : 'damaged' }
  }
  const inFile = document.getPageCount()
  const opened = Math.min(inFile, job.kind === 'receipt' ? MAX_PAGES : 1)
  const shares = sharesOf(document, inFile)
  const pages: Page[] = []
  for (let index = 0; index < opened; index += 1) {
    pages.push(...(await drawPage(document.getPage(index), shares[index] ?? 1)))
  }
  if (pages.length === 0) return { ok: false, reason: 'damaged' }
  return { ok: true, pages, pageCount: pages.length + inFile - opened }
}

/**
 * In how many parts each page of a PDF may be cut. The first images are the ones that are read, so each page keeps one
 * of them, and the tall pages share those that are left. With as many pages as images, none is cut.
 */
function sharesOf(document: Pdfium.PDFiumDocument, count: number): number[] {
  const left = MOST_PARTS - count
  if (left <= 0) return []
  const isTall = Array.from({ length: count }, (_, index) => {
    const page = document.getPage(index)
    const { originalWidth, originalHeight } = page.getOriginalSize()
    page.close()
    return cutsOf(originalWidth, originalHeight, PIXELS_PER_POINT) !== null
  })
  const tall = isTall.filter(Boolean).length
  let given = 0
  return isTall.map((mayBeCut) => {
    if (!mayBeCut) return 1
    given += 1
    return 1 + Math.floor(left / tall) + (given <= left % tall ? 1 : 0)
  })
}

/** Draws a page as large as its box allows, whatever size it says it has: a PDF has no pixels of its own. */
async function drawPage(page: Pdfium.PDFiumPage, parts: number): Promise<Page[]> {
  const { originalWidth, originalHeight } = page.getOriginalSize()
  if (!(originalWidth > 0 && originalHeight > 0)) throw new Error('The page has no size')
  const cuts = cutsOf(originalWidth, originalHeight, PIXELS_PER_POINT, parts)
  const { width: maxWidth, height: maxHeight } = box(job)
  const scale = Math.min(maxWidth / originalWidth, maxHeight / originalHeight)
  const { width, height } = cuts ?? {
    width: Math.max(1, Math.round(originalWidth * scale)),
    height: Math.max(1, Math.round(originalHeight * scale)),
  }
  // The fields of a form are drawn too: what a person typed in them is part of the receipt.
  const { data } = await page.render({ width, height, renderFormFields: true })
  page.close()
  if (cuts !== null) return await writeParts(data, 4, cuts)
  return [await write(sharp(data, { raw: { width, height, channels: 4 } }), job)]
}

async function open(): Promise<Rendered> {
  if (sniffType(bytes) !== job.mediaType) return { ok: false, reason: 'damaged' }
  if (job.mediaType !== 'application/pdf') return await openImage().catch(damaged)
  // Outside the refusal of a damaged file: a library that does not load says nothing about the file.
  const pdfium = (await import(pathToFileURL(pdfiumEntry).href)) as typeof Pdfium
  return await openPdf(pdfium).catch(damaged)
}

const damaged = (): Rendered => ({ ok: false, reason: 'damaged' })

/** An answer with a page that is too heavy would be refused by whoever reads it, as if this process had crashed. */
function withinWeight(rendered: Rendered): Rendered {
  const isTooHeavy = rendered.ok && rendered.pages.some((page) => page.bytes.length > MAX_PAGE_BYTES)
  return isTooHeavy ? { ok: false, reason: 'too-many-pixels' } : rendered
}

writeAnswer(process.stdout, withinWeight(await open()))
