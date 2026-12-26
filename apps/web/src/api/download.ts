/** Some browsers read the file a moment after the click, and a large one takes them a while. */
const RELEASE_AFTER = 60_000

/**
 * Saves the body of an answer as a file of the person. Ask for it with `parseAs: 'stream'`, so that the body is still
 * unread. Handle a refusal first: it is not the file, and throws.
 */
export async function saveFile(response: Response, name: string): Promise<void> {
  if (!response.ok) throw new Error(`The answer is not a file: ${response.status}`)
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = name
  // Outside the page, the click works in every current browser, and nothing of the page moves.
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER)
}
