import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

// An address with a host: `https://host/…`, `http://host/…`, or `//host/…` where a file can be named.
const ABSOLUTE = /\bhttps?:\/\/[^\s"'`<>\\)]+/gi
const WITHOUT_SCHEME = /(?<=(?:["'`(=]|url\()\s*)\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`<>\\)]*/gi

// Addresses that are in the bundle and that nothing fetches. Each one was looked up in the built script. An address
// that is not listed here fails the test, and has to be understood before it is added.
const NEVER_FETCHED = [
  // XML namespaces: the names of SVG, MathML, XLink and XHTML.
  /^http:\/\/www\.w3\.org\/(?:1998\/Math\/MathML|1999\/xhtml|1999\/xlink|2000\/svg|2000\/xmlns\/|XML\/1998\/namespace)$/,
  // React Router reads relative addresses against this base with `new URL(path, base)`.
  /^http:\/\/localhost$/,
  // The text of error messages of React, react-i18next and React Router, which point to their documentation.
  /^https:\/\/react\.dev\/errors\/$/,
  /^https:\/\/react\.i18next\.com\/latest\/usetranslation-hook$/,
  /^https:\/\/reactrouter\.com\/en\/main\/routers\/picking-a-router\.$/,
  // The same, in the warning of React Router for a browser without `URLSearchParams`.
  /^https:\/\/github\.com\/ungap\/url-search-params\.$/,
  // Links that a person follows: the attribution of the distances of trips, and where a key for them is made.
  /^https:\/\/www\.geoapify\.com\/$/,
  /^https:\/\/www\.openstreetmap\.org\/copyright$/,
  /^https:\/\/myprojects\.geoapify\.com$/,
]

const TEXT_FILE = /\.(?:html?|js|mjs|css|svg|json|map|txt|xml|webmanifest)$/

/** The addresses of other sites in a text, without the few that are known never to be fetched. */
export function outsideUrls(text: string): string[] {
  return [ABSOLUTE, WITHOUT_SCHEME]
    .flatMap((pattern) => [...text.matchAll(pattern)])
    .sort((a, b) => a.index - b.index)
    .map((match) => match[0])
    .filter((url) => !NEVER_FETCHED.some((pattern) => pattern.test(url)))
}

/** The addresses of other sites in the text files of a folder, as `file: address`, each one once. */
export async function outsideUrlsIn(folder: string): Promise<string[]> {
  const found = new Set<string>()
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const file = relative(folder, join(entry.parentPath, entry.name))
    if (!entry.isFile() || !TEXT_FILE.test(file)) continue
    for (const url of outsideUrls(await readFile(join(folder, file), 'utf8'))) found.add(`${file}: ${url}`)
  }
  return [...found].sort()
}
