import { DOMParser } from '@xmldom/xmldom'
import { SignedXml } from 'xml-crypto'
import { select } from 'xpath'

/** A SAML response that is refused. `code` says why in the log, and nowhere else. */
export class SamlRefused extends Error {
  override readonly name = 'SamlRefused'
  readonly code: string

  constructor(code: string) {
    super(code)
    this.code = code
  }
}

const SIGNATURE_ALGORITHMS: ReadonlySet<string | undefined> = new Set([
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512',
  'http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1',
])

const DIGEST_ALGORITHMS: ReadonlySet<string> = new Set([
  'http://www.w3.org/2001/04/xmlenc#sha256',
  'http://www.w3.org/2001/04/xmlenc#sha512',
])

const SIGNATURES = "//*[local-name(.)='Signature' and namespace-uri(.)='http://www.w3.org/2000/09/xmldsig#']"

/** One for the response and one for its assertion. */
const MAX_SIGNATURES = 2

/** SAML allows two in a signature: one leaves the signature itself out, and the other canonicalizes what is signed. */
const MAX_TRANSFORMS = 2

/**
 * What a response may hold, which leaves room for a person with several hundred groups. Anyone can send one, so it is
 * limited before it is parsed.
 */
const MAX_TAGS = 2_000
const MAX_QUOTES = 6_000
const MAX_PREFIX_LIST_LENGTH = 1_000

/**
 * Refuses a document with a signature that uses an algorithm we do not accept, such as SHA-1, which the library that
 * verifies the signatures would accept. It also limits what is parsed, so it comes before anything else reads the
 * document. It verifies nothing by itself.
 *
 * The algorithms are read by that same library, from every signature of the document, so that no way of writing one can
 * make it read another algorithm than the one checked here.
 */
export function assertSignatureAlgorithms(xml: string): void {
  assertFewNodes(xml)
  const document = parse(xml)
  const prefixLists = Array.from(document.getElementsByTagNameNS('*', 'InclusiveNamespaces'))
  if (prefixLists.some((element) => (element.getAttribute('PrefixList') ?? '').length > MAX_PREFIX_LIST_LENGTH)) {
    throw new SamlRefused('too_complex')
  }
  const signatures = select(SIGNATURES, document) as Element[]
  if (signatures.length > MAX_SIGNATURES) throw new SamlRefused('too_many_signatures')
  signatures.forEach(assertAllowed)
}

/**
 * Limits the nodes of every kind, from the text alone. An element, a comment or an instruction has a `<` of its own, a
 * text stands next to one, and an attribute has two quotes: the parser refuses one without them.
 */
function assertFewNodes(xml: string): void {
  let tags = 0
  let quotes = 0
  for (const character of xml) {
    if (character === '<') tags += 1
    else if (character === '"' || character === "'") quotes += 1
  }
  if (tags > MAX_TAGS || quotes > MAX_QUOTES) throw new SamlRefused('too_complex')
}

function parse(xml: string): Document {
  try {
    const document = new DOMParser({
      // For every level: a warning is about a document that is not well formed either. An entity that the document
      // declares is not known to the parser, which reports an error.
      errorHandler: () => {
        throw new SamlRefused('malformed_xml')
      },
    }).parseFromString(xml, 'text/xml')
    if (!document.documentElement) throw new SamlRefused('malformed_xml')
    return document
  } catch {
    // The parser throws errors of its own as well.
    throw new SamlRefused('malformed_xml')
  }
}

function assertAllowed(signature: Element): void {
  // In any namespace, so that no way of writing one leaves it out of the count.
  if (signature.getElementsByTagNameNS('*', 'Transform').length > MAX_TRANSFORMS) {
    throw new SamlRefused('too_many_transforms')
  }
  const signed = new SignedXml()
  try {
    signed.loadSignature(signature)
  } catch {
    // It names no algorithm that can be read.
    throw new SamlRefused('algorithm_not_allowed')
  }
  const references = signed.getReferences()
  // SAML asks for exactly one.
  if (references.length > 1) throw new SamlRefused('too_many_references')
  if (
    !SIGNATURE_ALGORITHMS.has(signed.signatureAlgorithm) ||
    !references.every(({ digestAlgorithm }) => DIGEST_ALGORITHMS.has(digestAlgorithm))
  ) {
    throw new SamlRefused('algorithm_not_allowed')
  }
}
