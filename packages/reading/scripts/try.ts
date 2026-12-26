// Reads one real receipt with the key in ANTHROPIC_API_KEY, and shows what the package returns. It sends the images to
// the provider and costs a fraction of a cent, so no test and no CI job runs it.
//
//   pnpm --filter @reimbear/reading try <image of each page, in order>
//
// The images are sent as they are, with the metadata that they hold. For a PDF, make an image of each page first.
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { createClaudeReader, estimateCost, type ReceiptImage } from '../src/index.ts'

const MEDIA_TYPES: Record<string, ReceiptImage['mediaType']> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

const files = process.argv.slice(2)
const apiKey = process.env.ANTHROPIC_API_KEY
const pages = files.flatMap((file) => {
  const mediaType = MEDIA_TYPES[extname(file).toLowerCase()]
  return mediaType === undefined ? [] : [{ file, mediaType }]
})

if (pages.length === 0 || pages.length < files.length) {
  console.error('Usage: try.ts <page.jpg|png|webp> [next page ...]')
  process.exitCode = 2
} else if (!apiKey) {
  console.error('Put the key of the provider in ANTHROPIC_API_KEY.')
  process.exitCode = 2
} else {
  const reader = createClaudeReader({ apiKey })
  const today = new Date().toISOString().slice(0, 10)
  const images = await Promise.all(
    pages.map(async ({ file, mediaType }) => ({ bytes: await readFile(file), mediaType })),
  )
  const start = performance.now()
  const result = await reader.read(images, { today })
  console.log(`${reader.name}, ${Math.round(performance.now() - start)} ms`)
  console.dir(result, { depth: null })
  if (result.usage) console.log(`About ${estimateCost(result.usage).amount} dollars`)
  if (!result.ok) process.exitCode = 1
}
