import { isLoopbackHost } from '../loopback.ts'
import type { EmailMessage, EmailTemplate, Locale } from './email.ts'
import { taxNameBefore } from './tax-name.ts'
import { de } from './templates/de.ts'
import { en, type Templates } from './templates/en.ts'
import { fr } from './templates/fr.ts'
import { it } from './templates/it.ts'

const languages: Record<Locale, Templates> = { en, fr, de, it }

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/g, (character) => ESCAPES[character] ?? character)
}

/** The most characters of a value that an email shows. */
export const VALUE_MAX_LENGTH = 100

/** The dots that separate the parts of a host. Browsers read the last three, of East Asian keyboards, like the first. */
const DOT = /[.\u3002\uff0e\uff61]/g

/** The start of an address, wherever a word can start. */
const WWW = /(?<![\p{L}\p{N}])(?:www[.\u3002\uff0e\uff61]\s*)+/giu

/** A host that a port, a path, a query or a fragment follows, such as `other.example/pay`. */
const HOST_BEFORE_PATH =
  /(?<![\p{L}\p{M}\p{N}_-])(?:[\p{L}\p{M}\p{N}_-]+[.\u3002\uff0e\uff61])+\p{L}[\p{L}\p{M}\p{N}-]+[.\u3002\uff0e\uff61]?(?=:\d|\/|[?#]\S)/gu

/** A dot inside a word, as in `other.example`, and those of a numeric address. */
const DOT_IN_WORD =
  /(?<=[\p{L}\p{M}\p{N}_-])[.\u3002\uff0e\uff61](?=\p{L})|(?<=\b\d{1,3})\.(?=\d{1,3}\.)|(?<=\.\d{1,3})\.(?=\d{1,3}\b)/gu

/** Takes no room, and is no character of a host: a name such as `Booking.com` reads the same, and is no link. */
const WORD_JOINER = '\u2060'

/**
 * Makes a value safe to stand in a sentence of ours. People choose the names that go into an email, and could use
 * them to write to somebody under our name.
 *
 * - It stays on one line. With a line break, a name could add a paragraph that reads as ours, or a header; with a
 *   bidirectional control, it could reorder the words around it.
 * - It is not and does not hold the address of a page, which a mail program would turn into a link: neither one that
 *   starts with `https://` or `www.`, nor a host with a path, whose dots get a space, nor a bare host such as
 *   `other.example`, whose dots get a character that nobody sees.
 * - It is too short to hold a message.
 */
function plainName(value: string): string {
  let name = value.replaceAll(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ')
  // Taking one out can bring the two sides of another together.
  for (let before = ''; before !== name; ) {
    before = name
    name = name.replaceAll('://', '').replaceAll(WWW, '')
  }
  name = name.replaceAll(HOST_BEFORE_PATH, (host) => host.replaceAll(DOT, '$& ')).trim()
  name = name.replaceAll(DOT_IN_WORD, `$&${WORD_JOINER}`)
  // Counted as code points, so that no character is cut in half.
  const characters = [...name]
  if (characters.length <= VALUE_MAX_LENGTH) return name
  return `${characters
    .slice(0, VALUE_MAX_LENGTH - 1)
    .join('')
    .trimEnd()}…`
}

/** Tells whether a link may be sent: what it holds opens an account, so it is never to be opened in clear. */
function isSafeLink(link: string): boolean {
  const url = URL.parse(link)
  if (url === null || /[\s\p{Cc}\p{Bidi_Control}]/u.test(link)) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g

/** The names of the values that a template takes. They are the same in every language. */
export function valuesNeededBy(template: EmailTemplate): string[] {
  const { subject, text } = en[template]
  return [...new Set([...`${subject}\n${text}`.matchAll(PLACEHOLDER)].map(([, name = '']) => name))]
}

/**
 * Writes an email in the language of its message. The HTML says the same as the text, with the link made clickable:
 * it has no style and loads nothing.
 */
export function renderEmail(message: EmailMessage): { subject: string; text: string; html: string } {
  const template = languages[message.locale][message.template]
  // An email that waited during an update can have been written without the name of the tax.
  const data: Record<string, string> = { tax: taxNameBefore(message.locale), ...message.data }

  // Placeholders are replaced in one pass, so a value that looks like a placeholder stays as it is.
  const fill = (text: string, show: (value: string, name: string) => string) =>
    text.replaceAll(PLACEHOLDER, (_placeholder, name: string) => {
      const value = data[name]
      if (value === undefined) throw new Error(`The template ${message.template} needs ${name}`)
      if (name !== 'link') return show(plainName(value), name)
      if (!isSafeLink(value)) throw new Error(`The link of the template ${message.template} is not an https address`)
      return show(value, name)
    })
  const asText = (value: string) => value
  const asHtml = (value: string, name: string) => {
    const escaped = escapeHtml(value)
    return name === 'link' ? `<a href="${escaped}">${escaped}</a>` : escaped
  }

  const subject = fill(template.subject, asText)
  const paragraphs = template.text.split('\n\n').map((paragraph) => `<p>${fill(escapeHtml(paragraph), asHtml)}</p>`)
  const html = `<!doctype html>
<html lang="${message.locale}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(subject)}</title>
</head>
<body>
${paragraphs.join('\n')}
</body>
</html>`
  return { subject, text: fill(template.text, asText), html }
}
