import { buffer } from 'node:stream/consumers'
import { ZipFile } from 'yazl'

/** The file of a batch that holds the one for the bank and the list, which then cannot be downloaded one by one. */
export async function bundle(files: readonly { name: string; content: Buffer }[], at: Date): Promise<Buffer> {
  const zip = new ZipFile()
  for (const { name, content } of files) zip.addBuffer(content, name, { mtime: at, compress: false })
  zip.end()
  return buffer(zip.outputStream)
}
