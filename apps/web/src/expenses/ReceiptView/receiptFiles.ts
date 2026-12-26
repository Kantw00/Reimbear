import type { Client } from 'openapi-fetch'
import { api } from '../../api/client.ts'
import { codeOf } from '../../api/errors.ts'

type FileRoute<Path, Type extends string> = {
  get: { parameters: { path: Path }; responses: { 200: { content: { [Key in Type]: Blob } } } }
}

/** The two routes that answer with a file. A generated type says nothing of the bytes, so they are described here. */
type FileRoutes = {
  '/api/receipts/{id}/pages/{page}': FileRoute<{ id: string; page: number }, 'image/webp'>
  '/api/receipts/{id}/original': FileRoute<{ id: string }, 'application/octet-stream'>
}

const files = api as unknown as Client<FileRoutes>

/** The picture of a page, counted from 1, or the code of the refusal. */
export async function pagePicture(id: string, page: number): Promise<Blob | string> {
  const { error, response } = await files.GET('/api/receipts/{id}/pages/{page}', {
    params: { path: { id, page } },
    // The body is read here: `api` answers for a request that fails, and not for a body that breaks off.
    parseAs: 'stream',
  })
  return response.ok ? response.blob().catch(codeOf) : codeOf(error)
}

/** The answer that holds the file as it was sent, still unread, or the code of the refusal. */
export async function originalFile(id: string): Promise<Response | string> {
  const { error, response } = await files.GET('/api/receipts/{id}/original', {
    params: { path: { id } },
    parseAs: 'stream',
  })
  return response.ok ? response : codeOf(error)
}
