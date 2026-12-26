import { expect, test } from 'vitest'
import { fileNameOf } from '../src/receipts/file-name.ts'

test.each([
  // The end that a system goes by is never the one that was sent.
  ['Invoice December.pdf.hta', 'application/pdf', 'Invoice December.pdf'],
  ['invoice.exe', 'application/pdf', 'invoice.pdf'],
  ['photo.jpg.PDF.js', 'image/jpeg', 'photo.jpg'],
  ['invoice.pdf', 'image/jpeg', 'invoice.jpg'],
  ['holiday.JPEG', 'image/jpeg', 'holiday.jpg'],
  ['invoice', 'image/webp', 'invoice.webp'],
  ['invoice.hta.pdf', 'application/pdf', 'invoice.hta.pdf'],
  // What the person wrote stays.
  ['Café du Port.jpg', 'image/jpeg', 'Café du Port.jpg'],
  ['Hôtel d’Angleterre (2 nuits), 50% payé.png', 'image/png', 'Hôtel d’Angleterre (2 nuits), 50% payé.png'],
  ['Rapport v1.2', 'application/pdf', 'Rapport v1.2.pdf'],
  ['Taxi 12.50.pdf', 'application/pdf', 'Taxi 12.50.pdf'],
  ['領収書.jpg', 'image/jpeg', '領収書.jpg'],
  // Written with a combining accent, as a Mac does.
  ['Cafe\u0301.jpg', 'image/jpeg', 'Café.jpg'],
  // What a file system or a shell reads.
  ['../../etc/passwd', 'image/png', 'etc-passwd.png'],
  ['C:\\temp\\lunch.jpg', 'image/jpeg', 'C-temp-lunch.jpg'],
  ['.htaccess', 'application/pdf', 'htaccess.pdf'],
  ['-rf lunch.pdf', 'application/pdf', 'rf lunch.pdf'],
  ['~root.pdf', 'application/pdf', 'root.pdf'],
  ['lunch$(id)`id`;id|id&id<a>b*c?d"e.pdf', 'application/pdf', 'lunch-(id)-id-id-id-id-a-b-c-d-e.pdf'],
  ['lunch\u202Efdp.exe', 'application/pdf', 'lunchfdp.pdf'],
  ['lunch\n\t\0\u200F\uFEFF\u2028.pdf', 'application/pdf', 'lunch.pdf'],
  ['lunch. . .', 'application/pdf', 'lunch.pdf'],
  // No file of Windows can have these names, whatever comes after.
  ['CON.pdf', 'application/pdf', '_CON.pdf'],
  ['lpt1.old.pdf', 'application/pdf', '_lpt1.old.pdf'],
  // Nothing is left to keep.
  ['...', 'application/pdf', 'receipt.pdf'],
  ['', 'image/png', 'receipt.png'],
  ['/\u202E/', 'image/png', 'receipt.png'],
] as const)('%j of the type %s is called %j', (sent, type, name) => {
  expect(fileNameOf(sent, type)).toBe(name)
  // It is named again each time that it is read.
  expect(fileNameOf(name, type)).toBe(name)
})

test('a name has 120 characters at most, with its end', () => {
  const long = fileNameOf(`${'\u{1F43B}'.repeat(300)}.hta`, 'application/pdf')
  expect(long).toBe(`${'\u{1F43B}'.repeat(116)}.pdf`)
  // Cut where another end would begin, or in front of a space.
  for (const sent of [
    `${'a'.repeat(112)}.pdf.pdf.pdf.exe`,
    `${'a'.repeat(115)} b.pdf`,
    `${'a'.repeat(112)}.pdfextra.pdf`,
    `${'a'.repeat(110)}.pdf.pdf.x`,
  ]) {
    const name = fileNameOf(sent, 'application/pdf')
    expect(name).toMatch(/^a+\.pdf$/)
    expect(fileNameOf(name, 'application/pdf')).toBe(name)
  }
})
