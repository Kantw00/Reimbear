import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

// A hex colour. `&#8217;` is a character of a page and `page#fff` is the end of an address, not colours, and
// `url(#fade)` names a part of a picture.
const HEX = /(?<![&\w])(?<!url\(["']?)#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)\(/gi

// The colour names of CSS. `transparent` and `currentColor` are not fixed colours, so they are not here.
const NAMES =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'

// The colours of the system, such as `CanvasText`: they do not come from the theme either. The second list holds
// those that are also everyday words of a script, as in `role="menu"`.
const SYSTEM_NAMES =
  'accentcolor accentcolortext activeborder activecaption activetext appworkspace buttonborder buttonface buttonhighlight buttonshadow buttontext canvastext captiontext fieldtext graytext highlighttext inactiveborder inactivecaption inactivecaptiontext infobackground infotext linktext marktext menutext selecteditem selecteditemtext threeddarkshadow threedface threedhighlight threedlightshadow threedshadow visitedtext windowframe windowtext'
const SYSTEM_WORDS = 'background canvas field highlight mark menu scrollbar window'

/**
 * One of the names, as a whole word of a value: not part of `white-space` or of `--rb-gold`, not the function
 * `tan(45deg)` and not the property of `background: none`.
 */
const word = (...names: string[]) =>
  new RegExp(String.raw`(?<![\w-])(?:${names.join(' ').replaceAll(' ', '|')})(?![\w(:-])`, 'gi')
const whole = (...names: string[]) => new RegExp(`^(?:${names.join(' ').replaceAll(' ', '|')})$`, 'i')

const NAME = word(NAMES, SYSTEM_NAMES, SYSTEM_WORDS)
const IS_NAME = whole(NAMES, SYSTEM_NAMES, SYSTEM_WORDS)
// A string of a script that is one name and nothing else, as in `fill="red"`.
const IS_NAME_ALONE = whole(NAMES, SYSTEM_NAMES)

// Properties whose values are names of things, never colours: `transition: background 160ms`, `animation: gold 1s`.
const TAKES_NO_COLOUR =
  /^(?:transition(?:-property)?|will-change|animation(?:-name)?|font(?:-family)?|content|quotes|grid-(?:area|template(?:-areas)?|row|column)(?:-start|-end)?|view-transition-name|container(?:-name)?|counter-(?:reset|increment|set)|anchor-name|position-anchor)$/i

type Found = Map<number, string>

function find(found: Found, text: string, pattern: RegExp, offset = 0) {
  for (const match of text.matchAll(pattern)) found.set(offset + match.index, match[0])
}

/** The same text with every match replaced by spaces, so that what is left keeps its place and its line. */
const blank = (text: string, pattern: RegExp) => text.replace(pattern, (match) => match.replace(/[^\n]/g, ' '))

/**
 * A style sheet is read declaration by declaration: comments, strings and addresses are set aside, then each value
 * is read up to its `;`, over as many lines as it takes. Selectors and the conditions of `@media` are not values.
 */
function inStyleSheet(sheet: string): Found {
  const found: Found = new Map()
  let text = blank(sheet, /\/\*[\s\S]*?\*\//g)
  text = blank(text, /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g)
  text = text.replace(/(?<=\burl\()[^)]*/gi, (address) => ' '.repeat(address.length))
  for (const chunk of text.matchAll(/[^{};]+/g)) {
    const colon = chunk[0].indexOf(':')
    if (text[chunk.index + chunk[0].length] === '{' || colon === -1) continue
    const property = chunk[0].slice(0, colon).trim()
    const value = chunk[0].slice(colon + 1)
    const offset = chunk.index + colon + 1
    find(found, value, HEX, offset)
    find(found, value, COLOUR_FUNCTION, offset)
    if (!TAKES_NO_COLOUR.test(property)) find(found, value, NAME, offset)
  }
  return found
}

// What a CSS value is made of besides colours. A string of a script that holds a colour name is read as a value
// when all its words are of these kinds and at least one of them is: a sentence about a red button is not.
const VALUE_WORDS =
  'solid dashed dotted double groove ridge inset outset none hidden transparent currentcolor inherit initial unset revert thin medium thick to top bottom left right center at in srgb from circle ellipse closest-side farthest-side closest-corner farthest-corner underline overline line-through wavy no-repeat repeat repeat-x repeat-y cover contain fixed scroll local auto padding-box border-box content-box !important'
const IS_VALUE_WORD = new RegExp(
  [
    `^(?:${VALUE_WORDS.replaceAll(' ', '|')})$`,
    // A number or a length, a hex colour, a function, a custom property.
    String.raw`^[+-]?(?:\d+\.?\d*|\.\d+)(?:[a-z]{1,4}|%)?$`,
    '^#[0-9a-f]{3,8}$',
    String.raw`^[a-z][a-z-]*\($`,
    String.raw`^--[\w-]+$`,
    // A property that takes a colour, as in `style="color: red"`.
    '^(?:color|background(?:-color)?|border(?:-[a-z-]+)?|outline(?:-color)?|fill|stroke|(?:box|text)-shadow|text-decoration(?:-color)?|caret-color|accent-color|column-rule(?:-color)?|stop-color|flood-color|lighting-color):$',
  ].join('|'),
  'i',
)
// What a template puts into a string: `${ring}`. It is read as one word that says nothing either way.
const INSERTED = /\$\{[^}]*\}/g
const IS_NEUTRAL = /^(?:\/|\)|§)$/

function looksLikeValue(text: string): boolean {
  const words = text.match(/[^\s,;():]+[(:]?|\)/g) ?? []
  let colours = 0
  let others = 0
  for (const one of words) {
    if (IS_NAME.test(one)) colours += 1
    else if (IS_VALUE_WORD.test(one)) others += 1
    else if (!IS_NEUTRAL.test(one)) return false
  }
  return colours > 0 && others > 0
}

/** What stands between each pair of neighbouring quotes of one kind, with its place in the text. */
function* betweenQuotes(text: string, quote: string, overLines: boolean): Generator<[offset: number, text: string]> {
  let previous = -1
  for (let index = text.indexOf(quote); index !== -1; index = text.indexOf(quote, index + 1)) {
    if (text[index - 1] === '\\') continue
    const between = text.slice(previous + 1, index)
    if (previous !== -1 && (overLines || !between.includes('\n'))) yield [previous + 1, between]
    previous = index
  }
}

/**
 * In a script, colours are in strings. Hex colours and colour functions are looked for everywhere. A colour name
 * counts when it is a whole string, or a word of a string that reads as a CSS value, such as `'1px solid red'`.
 * Strings are taken as what stands between two quotes: an apostrophe in a comment then gives a "string" of ordinary
 * code, which does not read as a value.
 */
function inScript(script: string): Found {
  const found: Found = new Map()
  find(found, script, HEX)
  find(found, script, COLOUR_FUNCTION)
  for (const quote of ['"', "'", '`']) {
    for (const [offset, text] of betweenQuotes(script, quote, quote === '`')) {
      if (IS_NAME_ALONE.test(text)) found.set(offset, text)
      const value = text.replace(INSERTED, (inserted) => '§'.padEnd(inserted.length))
      if (looksLikeValue(value)) find(found, value, NAME, offset)
    }
  }
  return found
}

/**
 * The colours written in a style sheet or a script, as `line: colour`: hex colours, colour functions, colour names
 * and the colours of the system. A colour taken from the theme is a `var(--rb-…)` and is not reported, nor is
 * `color-mix()`, which only blends such colours.
 */
export function fixedColours(text: string, kind: 'css' | 'script'): string[] {
  const found = kind === 'css' ? inStyleSheet(text) : inScript(text)
  return [...found]
    .sort(([a], [b]) => a - b)
    .map(([offset, colour]) => `${text.slice(0, offset).split('\n').length}: ${colour}`)
}

/**
 * The fixed colours in the style sheets and scripts of a folder, as `file:line: colour`. Folders and files named in
 * `except` are skipped.
 */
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
