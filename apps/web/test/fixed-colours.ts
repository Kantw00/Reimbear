import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

const HEX = /(?<![&\w(])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi

// The colour names of CSS. `transparent` and `currentColor` are not fixed colours, so they are not here.
const NAMES =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'

// In a style sheet, a colour name is a word of a value: after the colon of a declaration, and not part of a longer
// name such as `white-space` or `--rb-gold`.
const NAME_IN_CSS = new RegExp(String.raw`(?<=:[^;{}]*)(?<![\w-])(?:${NAMES.replaceAll(' ', '|')})(?![\w-])`, 'gi')
// In a script, a colour name is a whole string, as in `fill="red"` or `color: 'red'`.
const NAME_IN_SCRIPT = new RegExp(String.raw`(?<=(["'\`]))(?:${NAMES.replaceAll(' ', '|')})(?=\1)`, 'gi')

/**
 * The colours written in a style sheet or a script: hex colours, colour functions and colour names. A colour taken
 * from the theme is a `var(--rb-…)` and is not reported, nor is `color-mix()`, which only blends such colours.
 */
export function fixedColours(text: string, kind: 'css' | 'script'): string[] {
  const patterns = [HEX, COLOUR_FUNCTION, kind === 'css' ? NAME_IN_CSS : NAME_IN_SCRIPT]
  return text.split('\n').flatMap((line, index) =>
    patterns
      .flatMap((pattern) => [...line.matchAll(pattern)])
      .sort((a, b) => a.index - b.index)
      .map((match) => `${index + 1}: ${match[0]}`),
  )
}

/** The fixed colours in the style sheets and scripts of a folder, as `file:line: colour`. Folders named in `except` are skipped. */
export async function fixedColoursIn(folder: string, options: { except?: string[] } = {}): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const file = relative(folder, join(entry.parentPath, entry.name))
    const kind = /\.css$/.test(file) ? 'css' : /\.[cm]?[jt]sx?$/.test(file) ? 'script' : undefined
    if (!entry.isFile() || kind === undefined) continue
    if (file.split(/[\\/]/).some((part) => options.except?.includes(part))) continue
    for (const colour of fixedColours(await readFile(join(folder, file), 'utf8'), kind)) found.push(`${file}:${colour}`)
  }
  return found.sort()
}
