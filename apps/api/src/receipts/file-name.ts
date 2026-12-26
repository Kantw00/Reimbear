import type { AcceptedType } from '../preview/protocol.ts'

/** The one end that the name of a file of each type has. */
export const EXTENSIONS: Readonly<Record<AcceptedType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** With its end. */
const LONGEST = 120

/** Of a longer name, only the last characters are looked at. */
const READ_AT_MOST = 1_000

/** What cannot be seen or changes the direction. The joiners and the variation selectors stay: scripts need them. */
const UNSEEN =
  /(?!\u200C|\u200D|[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** What a file system takes for a path or refuses, and what a shell takes for a command. */
const READ_BY_SYSTEMS = /[/\\:*?"<>|$`;&]+/g

/** The end that a system would open the file by. A number after a point, as in `v1.2`, is none. */
const ANY_END = /\.(?=[^.]*[a-z])[a-z0-9]{1,10}$/i
const OWN_ENDS = /(?:\.(?:pdf|jpe?g|png|webp|hei[cf]))+$/i

/** Names that Windows keeps for devices, whatever comes after a point. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i

/**
 * The name under which a receipt is stored, shown and saved. Whoever sends a file chooses its name, and somebody else
 * opens it: so the end is that of the type that was recognised, and of the rest only what is a name is kept. A name that
 * came from here stays as it is.
 */
export function fileNameOf(sent: string, type: AcceptedType): string {
  const end = `.${EXTENSIONS[type]}`
  const clean = trimmed(sent.slice(-READ_AT_MOST).normalize('NFC').replace(UNSEEN, '').replace(READ_BY_SYSTEMS, '-'))
  const base = trimmed(clean.replace(ANY_END, '').replace(OWN_ENDS, ''))
  const safe = base.replace(DEVICE, '_$&')
  // The cut can leave another end behind.
  const short = trimmed([...safe].slice(0, LONGEST - end.length).join('')).replace(OWN_ENDS, '')
  return `${short || 'receipt'}${end}`
}

/** Without the points that hide a file, the dashes that make an option, and the spaces and points that Windows drops. */
const trimmed = (name: string) => name.replace(/^[\s.~-]+/, '').replace(/[\s.-]+$/, '')
