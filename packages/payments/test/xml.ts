/** An element read back from a document: its children, or its text. */
export type Node = { name: string; attributes: string; children: Node[]; text: string }

const TOKEN = /<(\/?)([A-Za-z0-9]+)((?: [A-Za-z:]+="[^"<]*")*)>|([^<]+)/y
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Reads a document without comments, CDATA or empty elements, and throws at the first thing that is not in order. */
export function readXml(document: string): Node {
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n'
  if (!document.startsWith(declaration)) throw new Error('The declaration is missing')
  const top: Node = { name: '', attributes: '', children: [], text: '' }
  const open = [top]
  TOKEN.lastIndex = declaration.length
  while (TOKEN.lastIndex < document.length) {
    const start = TOKEN.lastIndex
    const token = TOKEN.exec(document)
    const parent = open.at(-1)
    if (!token || !parent) throw new Error(`Not XML from ${JSON.stringify(document.slice(start, start + 40))}`)
    const [, slash, name = '', attributes = '', text] = token
    if (text !== undefined) parent.text += unescapeText(text)
    else if (slash) {
      if (parent.name !== name) throw new Error(`${name} closes ${parent.name}`)
      if (parent.children.length > 0) {
        if (parent.text.trim() !== '') throw new Error(`${name} mixes text and elements`)
        parent.text = ''
      }
      open.pop()
    } else {
      const node: Node = { name, attributes: attributes.trim(), children: [], text: '' }
      parent.children.push(node)
      open.push(node)
    }
  }
  const [root, ...others] = top.children
  if (!root || others.length > 0 || open.length !== 1) throw new Error('Not one complete element')
  return root
}

function unescapeText(text: string): string {
  return text.replace(/&(?:(\w+);)?/g, (whole, entity: string | undefined) => {
    const character = entity && ENTITIES[entity]
    if (!character) throw new Error(`${whole} is not an entity`)
    return character
  })
}

/** The texts found at a path such as `PmtInf/Dbtr/Nm`, in the order of the document. */
export function texts(node: Node, path: string): string[] {
  return find(node, path).map((found) => found.text)
}

export function find(node: Node, path: string): Node[] {
  return path
    .split('/')
    .reduce<Node[]>(
      (nodes, name) => nodes.flatMap((one) => one.children.filter((child) => child.name === name)),
      [node],
    )
}
