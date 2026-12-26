import { saveFile } from '../../../api/download.ts'
import { codeOf } from '../../../api/errors.ts'

/**
 * Saves the file of an answer under the name that the server gives it. Ask with `parseAs: 'stream'`. Returns the code of
 * a refusal, or null.
 */
export async function saveAnswer(asked: Promise<{ response: Response; error?: unknown }>): Promise<string | null> {
  const { response, error } = await asked
  if (!response.ok) return codeOf(error)
  const [, name = 'reimbear'] = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '') ?? []
  // The body can still break off while it arrives.
  return saveFile(response, name).then(() => null, codeOf)
}
