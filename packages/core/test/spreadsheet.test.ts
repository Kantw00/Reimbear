import { expect, test } from 'vitest'
import { spreadsheetText } from '../src/index.ts'

test.each([
  // At the start of the text.
  ['=1+1', "'=1+1"],
  ['+1', "'+1"],
  ['-1', "'-1"],
  ['@SUM(A1)', "'@SUM(A1)"],
  ['＝1+1', "'＝1+1"],
  ['＋1', "'＋1"],
  ['－1', "'－1"],
  ['＠SUM(A1)', "'＠SUM(A1)"],
  [' =1', " '=1"],
  // After a character that may start a cell or a line.
  ['x,=1+1', "x,'=1+1"],
  ['x;=1+1;-2; 3', "x;'=1+1;'-2; 3"],
  ['x\t=1', "x\t'=1"],
  ['x\n=1', "x\n'=1"],
  ['x\r\n=1', "x\r\n'=1"],
  ['x\u2028=1', "x\u2028'=1"],
  ['x"=1', `x"'=1`],
  ['x,＝1', "x,'＝1"],
  // With spaces or invisible characters between.
  ['x, @a', "x, '@a"],
  ['x;  =1', "x;  '=1"],
  ['x;\u00a0=1', "x;\u00a0'=1"],
  ['x,\u200b=1', "x,\u200b'=1"],
  [' \ufeff=1', " \ufeff'=1"],
  // Behind invisible characters at the start, which are removed.
  ['\ufeff=1+1', "'=1+1"],
  ['\u200b=1', "'=1"],
  ['\u0000\u200d\u2060=1', "'=1"],
  ['\ufeffJana', 'Jana'],
  // A tab or a line break at the start.
  ['\tx', "'\tx"],
  ['\nx', "'\nx"],
  ['\rx', "'\rx"],
  ['\ufeff\tx', "'\tx"],
  ['\t=1', "'\t'=1"],
  ['\r=1', "'\r'=1"],
  ['\n=1', "'\n'=1"],
  // From a tab or a line break on, each sign and the start are marked.
  ['\tlunch', "'\tlunch"],
  ['\r\n=1', "'\r\n'=1"],
  ['\u0085x', "'\u0085x"],
  // After a control character that is not a line break, and in several places.
  ['x\u0000=1', "x\u0000'=1"],
  ['=1;+2,-3\t@4', "'=1;'+2,'-3\t'@4"],
  ['x; \u00a0 =1+1', "x; \u00a0 '=1+1"],
  ['x" @SUM(A1)', `x" '@SUM(A1)`],
  ['=HYPERLINK("http://example.com")', `'=HYPERLINK("http://example.com")`],
])('no part of %j becomes a formula', (text, expected) => {
  expect(spreadsheetText(text)).toBe(expected)
  // A writer may change the characters of a text for its encoding, and ask again.
  expect(spreadsheetText(expected)).toBe(expected)
})

test.each([
  'Müller, Söhne & Co',
  'Jean-Pierre Noël',
  'Café-Bar - Zoé + Léa',
  'Taxi - hotel; 1+1=2',
  'jana@example.com',
  "D'Arc, Zoë",
  'the "big" one',
  'one\r\ntwo',
  'lunch 🍽️',
  '',
])('the ordinary %j is left as it is', (text) => {
  expect(spreadsheetText(text)).toBe(text)
})

test('a long text of tabs or spaces is written at once', () => {
  const started = Date.now()
  for (const char of ['\t', ' ', ';', '\u200b', '=', ' =']) spreadsheetText(`x${char.repeat(100_000)}x`)
  expect(Date.now() - started).toBeLessThan(2000)
})
