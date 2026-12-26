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

type Page = { bytes: Buffer; width: number; height: number }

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

async function openImage(): Promise<Rendered> {
  const options = { sequentialRead: true, failOn: 'error' } as const
  const header = await sharp(bytes, { ...options, limitInputPixels: false }).metadata()
  if (header.width * header.height > MAX_INPUT_PIXELS) return { ok: false, reason: 'too-many-pixels' }
  const image = sharp(bytes, { ...options, limitInputPixels: MAX_INPUT_PIXELS })
    .autoOrient()
    .resize({ ...box(job), fit: 'inside', withoutEnlargement: true })
  return { ok: true, pages: [await write(image, job)], pageCount: 1 }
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
  const pageCount = document.getPageCount()
  const pages: Page[] = []
  for (let index = 0; index < Math.min(pageCount, job.kind === 'receipt' ? MAX_PAGES : 1); index += 1) {
    pages.push(await drawPage(document.getPage(index)))
  }
  return pages.length === 0 ? { ok: false, reason: 'damaged' } : { ok: true, pages, pageCount }
}

/** Draws a page as large as its box allows, whatever size it says it has: a PDF has no pixels of its own. */
async function drawPage(page: Pdfium.PDFiumPage): Promise<Page> {
  const { originalWidth, originalHeight } = page.getOriginalSize()
  if (!(originalWidth > 0 && originalHeight > 0)) throw new Error('The page has no size')
  const { width: maxWidth, height: maxHeight } = box(job)
  const scale = Math.min(maxWidth / originalWidth, maxHeight / originalHeight)
  const width = Math.max(1, Math.round(originalWidth * scale))
  const height = Math.max(1, Math.round(originalHeight * scale))
  // The fields of a form are drawn too: what a person typed in them is part of the receipt.
  const { data } = await page.render({ width, height, renderFormFields: true })
  page.close()
  return await write(sharp(data, { raw: { width, height, channels: 4 } }), job)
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
