/** Invisible characters at the start, such as a byte order mark or a zero-width space. Tabs and line breaks stay. */
const INVISIBLE_START = /^(?:(?![\t\n\v\f\r\u0085])[\p{Cc}\p{Default_Ignorable_Code_Point}])+/u

/**
 * The place before a character that starts a formula, in its usual or its full-width form, where a cell may start: at
 * the start of the text, or after a comma, a semicolon, a double quote, a tab or a line break. Spaces and invisible
 * characters may stand between, because some spreadsheets skip them.
 */
const FORMULA_START =
  /(?=[=+\-@＝＋－＠])(?<=(?:^|[,;"\p{Cc}\u2028\u2029])[\s\p{Cc}\p{Default_Ignorable_Code_Point}]*)/gu

const TAB_OR_LINE_BREAK_START = /^(?=[\t\n\v\f\r\u0085\u2028\u2029])/

/**
 * A text for a cell of a file that a spreadsheet may open: an apostrophe stops every formula in it. The spreadsheet may
 * split the file with another separator than its own, so what looks like the start of a cell inside the text counts
 * too. The quotes around a cell belong to whoever writes the file. A text that went through here once stays the same.
 */
export function spreadsheetText(text: string): string {
  return text.replace(INVISIBLE_START, '').replace(FORMULA_START, "'").replace(TAB_OR_LINE_BREAK_START, "'")
}
