import { describe, expect, test } from 'vitest'
import type { EmailMessage, EmailTemplate, Locale } from '../src/jobs/email.ts'
import { renderEmail } from '../src/jobs/render.ts'
import { taxName } from '../src/jobs/tax-name.ts'
import { de } from '../src/jobs/templates/de.ts'
import { en, type Templates } from '../src/jobs/templates/en.ts'
import { fr } from '../src/jobs/templates/fr.ts'
import { it } from '../src/jobs/templates/it.ts'

const languages: Record<Locale, Templates> = { en, fr, de, it }
const translations = { fr, de, it }
const names = Object.keys(en) as EmailTemplate[]

const invitation: EmailMessage = {
  to: 'x@example.com',
  locale: 'en',
  template: 'invitation',
  data: { companyName: 'Acme', inviterName: 'Ada', link: 'https://reimbear.example/invitation#token' },
}

/** A value for each placeholder that a notice can have. */
const noticeData = {
  actorName: 'Ada',
  ownerName: 'Ben',
  title: 'Geneva in December',
  amount: 'CHF 46.50',
  reason: 'One receipt is unreadable',
  batchNumber: '7',
  numbers: '12, 14',
  titles: 'Geneva in December, Café du Port',
  percent: '80',
  count: '12',
  tax: 'VAT',
}

function placeholders(text: string): string[] {
  return [...new Set(text.match(/\{\{[^}]+\}\}/g))].sort()
}

/** Every subject and every text of a language, each under a name that says where it is. */
function flatten(templates: Templates): [where: string, text: string][] {
  return Object.entries(templates).flatMap(([name, { subject, text }]) => [
    [`${name} subject`, subject] as [string, string],
    [`${name} text`, text] as [string, string],
  ])
}

/**
 * What a person does with a report or an expense is "to send" it, in every language. These are the words for "to submit"
 * in all their forms. In German the verb can stand in two parts, as in "reichen Sie sie ein"; the Italian "inoltre"
 * means "moreover".
 */
const SUBMITTING = {
  en: /submi(?:t|ss)/i,
  fr: /soumet|soumi[st]/i,
  de: /ein(?:zu)?(?:ge)?reich|(?<!\p{L})(?:reich|gereicht)\p{L}*(?!\p{L})[^.!?]*(?<!\p{L})ein(?=\s*(?:[.,:;!?]|und |oder |$))/iu,
  it: /inoltr(?!e(?!\p{L}))/iu,
}

test('every language has every template, with the same placeholders', () => {
  for (const templates of Object.values(translations)) {
    expect(Object.keys(templates).sort()).toEqual([...names].sort())
    for (const name of names) {
      expect(placeholders(templates[name].subject), name).toEqual(placeholders(en[name].subject))
      expect(placeholders(templates[name].text), name).toEqual(placeholders(en[name].text))
    }
  }
})

test('each template takes the values that are given to it, and no other', () => {
  const taken = Object.fromEntries(
    names.map((name) => [name, placeholders(en[name].subject + en[name].text).map((key) => key.slice(2, -2))]),
  )
  expect(taken).toEqual({
    invitation: ['companyName', 'inviterName', 'link'],
    'verify-email': ['link'],
    'reset-password': ['link'],
    'password-changed': [],
    'second-factor-changed': [],
    'sso-linked': ['companyName'],
    'sso-stopped': ['companyName', 'link'],
    'use-company-sign-in': ['companyName', 'link'],
    'alert-admin-added': ['companyName'],
    'alert-admin-removed': ['companyName'],
    'alert-sso-changed': ['companyName'],
    'alert-emergency-access': ['companyName'],
    'alert-repeated-failures': ['companyName'],
    'report-submitted': ['amount', 'link', 'ownerName', 'title'],
    'approval-waiting': ['amount', 'link', 'ownerName', 'title'],
    'nobody-can-approve': ['link', 'ownerName'],
    'report-approved': ['actorName', 'amount', 'link', 'title'],
    'report-returned': ['actorName', 'amount', 'link', 'reason', 'title'],
    'approved-report-returned': ['actorName', 'amount', 'link', 'ownerName', 'reason', 'title'],
    'report-to-review': ['amount', 'link', 'ownerName', 'title'],
    'report-corrected': ['amount', 'link', 'tax', 'title'],
    'report-reversed': ['actorName', 'amount', 'link', 'reason', 'title'],
    'report-reimbursed': ['amount', 'link', 'title'],
    'report-submitted-single': ['amount', 'link', 'ownerName', 'title'],
    'approval-waiting-single': ['amount', 'link', 'ownerName', 'title'],
    'nobody-can-approve-single': ['link', 'ownerName'],
    'report-approved-single': ['actorName', 'amount', 'link', 'title'],
    'report-returned-single': ['actorName', 'amount', 'link', 'reason', 'title'],
    'report-to-review-single': ['amount', 'link', 'ownerName', 'title'],
    'report-corrected-single': ['amount', 'link', 'tax', 'title'],
    'report-reversed-single': ['actorName', 'amount', 'link', 'reason', 'title'],
    'report-reimbursed-single': ['amount', 'link', 'title'],
    'comment-added-single': ['actorName', 'link', 'title'],
    'expenses-submitted': ['actorName', 'count', 'link'],
    'nobody-can-approve-expenses': ['actorName', 'count', 'link'],
    'reports-reimbursed': ['amount', 'link', 'numbers', 'titles'],
    'reports-settled': ['link', 'titles'],
    'comment-added': ['actorName', 'link', 'title'],
    'comment-added-on-expense': ['actorName', 'link', 'title'],
    'expense-waiting': ['link'],
    'bank-account-to-confirm': ['actorName', 'link'],
    'bank-account-entered': ['actorName', 'link'],
    'bank-account-changed': ['actorName', 'link'],
    'bank-account-used-again': ['actorName', 'link'],
    'bank-account-refused': ['actorName', 'link'],
    'company-account-refused': ['actorName', 'link'],
    'batch-cancelled': ['actorName', 'batchNumber', 'link', 'reason'],
    'approval-rules-changed': ['actorName', 'link'],
    'mileage-rate-changed': ['actorName', 'link'],
    'reading-key-changed': ['actorName', 'link'],
    'reading-budget': ['link', 'percent'],
    'reading-stopped': ['link'],
    'maps-key-changed': ['actorName', 'link'],
    'maps-stopped': ['link'],
  })
})

test('the English subjects are the ones that are announced', () => {
  expect(names.map((name) => en[name].subject)).toEqual([
    'You are invited to join {{companyName}} on Reimbear',
    'Confirm your email address',
    'Reset your Reimbear password',
    'Your Reimbear password was changed',
    'Your Reimbear second factor was changed',
    'You can now sign in through {{companyName}}',
    'You need a password to open {{companyName}}',
    'Sign in to Reimbear through {{companyName}}',
    'New administrator in {{companyName}}',
    'Administrator removed in {{companyName}}',
    'Single sign-on settings changed in {{companyName}}',
    'Emergency access used in {{companyName}}',
    'Repeated failed sign-ins in {{companyName}}',
    'A report is waiting for your approval',
    'A report is still waiting for your approval',
    'Nobody can approve a report',
    'Your report was approved',
    'Your report came back to you',
    'Something you approved was sent back',
    'A report is ready for review',
    'Accounting changed something in your report',
    'Your report was reversed',
    'Your expenses were reimbursed',
    'An expense is waiting for your approval',
    'An expense is still waiting for your approval',
    'Nobody can approve an expense',
    'Your expense was approved',
    'Your expense came back to you',
    'An expense is ready for review',
    'Accounting changed something in your expense',
    'Your expense was reversed',
    'Your expense was reimbursed',
    'New comment on an expense',
    '{{count}} expenses are waiting for your approval',
    'Nobody can approve {{count}} expenses',
    'Your expenses were reimbursed',
    'Your expenses were settled',
    'New comment on a report',
    'New comment on an expense',
    'Some of your expenses are in no report',
    'A bank account is waiting to be confirmed',
    'A bank account was entered',
    'Your bank account was changed',
    'Your earlier bank account is used again',
    'Your bank account was refused',
    'The bank account of your company was refused',
    'A payment was cancelled',
    'The approval rules were changed',
    'A mileage rate was changed',
    'The key for reading receipts was changed',
    'The budget for reading receipts has reached {{percent}}%',
    'Receipts are no longer read',
    'The key for measuring distances was changed',
    'Distances are no longer measured',
  ])
})

test('an expense that was sent on its own is called a report in no language', () => {
  const report = { en: /report/i, fr: /notes? de frais/i, de: /abrechnung/i, it: /not[ae] spese/i }
  // A payment can be for reports and for such expenses.
  const either = names.filter((name) => name.endsWith('-single') || name.startsWith('reports-'))
  expect(either).toHaveLength(12)
  for (const locale of Object.keys(languages) as Locale[]) {
    for (const name of either) {
      const { subject, text } = languages[locale][name]
      expect(`${subject} ${text}`, `${locale} ${name}`).not.toMatch(report[locale])
    }
  }
})

describe('the name of the tax in the emails about a correction', () => {
  const VAT = /\b(?:VAT|TVA|IVA|MWST|MwSt|Mehrwert\p{L}*)\b/u

  test.each([
    ['en', 'the VAT', 'the tax'],
    ['fr', 'la TVA', 'la taxe'],
    ['de', 'die MWST', 'die Steuer'],
    ['it', 'l’IVA', 'l’imposta'],
  ] as const)('is the one of the country, or the general word where we have no rules (%s)', (locale, vat, tax) => {
    for (const template of ['report-corrected', 'report-corrected-single'] as const) {
      const write = (values: Record<string, string>) => {
        const data = { title: 'Geneva', amount: 'CHF 46.50', link: 'https://reimbear.example/reports/1', ...values }
        return renderEmail({ ...invitation, locale, template, data }).text
      }
      expect(write({ tax: taxName(locale, 'CH') })).toContain(` ${vat}. `)
      expect(write({ tax: taxName(locale, 'KE') })).toContain(` ${tax}. `)
      expect(write({ tax: taxName(locale, 'KE') })).not.toMatch(VAT)
      // It was written before an update, and is sent after it.
      expect(write({})).toBe(write({ tax: taxName(locale, 'CH') }))
    }
  })

  test('is written in no template itself', () => {
    for (const templates of Object.values(languages)) {
      expect(flatten(templates).filter(([, text]) => VAT.test(text))).toEqual([])
    }
  })
})

test('a report or an expense is sent, and never submitted, in the four languages', () => {
  for (const locale of ['en', 'fr', 'de', 'it'] as const) {
    expect(flatten(languages[locale]).filter(([, text]) => SUBMITTING[locale].test(text))).toEqual([])
  }
})

test('French, German and Italian use the formal address', () => {
  // A whole word, with letters such as "ê" counted as letters: "requêtes" does not hold "tes".
  const word = (words: string) => new RegExp(String.raw`(?<!\p{L})(?:${words})(?!\p{L})`, 'iu')
  const informal = {
    fr: word('tu|toi|ton|ta|tes'),
    de: word(String.raw`du|dich|dir|dein\p{L}*`),
    it: word('tu|tuo|tua|tuoi|tue|ti'),
  }
  for (const [language, templates] of Object.entries(translations)) {
    const pattern = informal[language as keyof typeof informal]
    expect(flatten(templates).filter(([, text]) => pattern.test(text))).toEqual([])
  }
})

test('every email of every language is filled in completely', () => {
  const data = { ...invitation.data, ...noticeData }
  for (const locale of Object.keys(languages) as Locale[]) {
    for (const template of names) {
      const { subject, text, html } = renderEmail({ ...invitation, locale, template, data })
      for (const part of [subject, text, html]) expect(part, `${locale} ${template}`).not.toMatch(/[{}]|undefined/)
      expect(subject).not.toContain('\n')
      expect(html).toContain(`<html lang="${locale}">`)
    }
  }
})

test('the HTML holds the text in paragraphs, with the link as an anchor and nothing to load', () => {
  const { text, html } = renderEmail(invitation)
  const paragraphs = [...html.matchAll(/<p>(.*?)<\/p>/gs)].map(([, content]) => content)
  expect(paragraphs.join('\n\n').replaceAll(/<\/?a\b[^>]*>/g, '')).toBe(text)
  const link = 'https://reimbear.example/invitation#token'
  expect(html).toContain(`<p><a href="${link}">${link}</a></p>`)
  expect(html).not.toMatch(/<(?:img|link|style|script)\b|\b(?:src|style|class)=/)
})

test('a value is shown as it is, and never becomes markup', () => {
  const data = { ...invitation.data, companyName: '<script>x</script>', inviterName: `"A" & 'B' $& {{link}}` }
  const { subject, text, html } = renderEmail({ ...invitation, data })
  expect(subject).toBe('You are invited to join <script>x</script> on Reimbear')
  expect(text).toContain(`"A" & 'B' $& {{link}} has invited you`)
  expect(html).not.toContain('<script>')
  expect(html).toContain('&lt;script&gt;x&lt;/script&gt;')
  expect(html).toContain('&quot;A&quot; &amp; &#39;B&#39; $&amp; {{link}} has invited you')
})

/** A text as people see it, without the character that keeps a host from being a link. */
const seen = (text: string) => text.replaceAll('\u2060', '')

test('a value stays on one line, so it cannot add a header or a paragraph', () => {
  const data = {
    ...invitation.data,
    companyName: ' Acme\r\nBcc: eve@example.com\u2028\u2029SA\n',
    inviterName:
      'Ada\n\nYour account is blocked.\r\n\r\nOpen\u2028\u2028https://other.example\u0085\u0000\u202e\t!\n\n',
  }
  const company = 'Acme Bcc: eve@example.com SA'
  const inviter = 'Ada Your account is blocked. Open httpsother.example !'
  for (const locale of Object.keys(languages) as Locale[]) {
    const template = languages[locale].invitation
    const email = renderEmail({ ...invitation, locale, data })
    const [subject, text, html] = [seen(email.subject), seen(email.text), seen(email.html)]
    expect(subject).toBe(template.subject.replace('{{companyName}}', company))
    expect(text).toContain(inviter)
    expect(text).toContain(company)
    expect(text).not.toMatch(/[^\P{Cc}\n]|[\u2028\u2029\u202e]/u)
    expect(text.split('\n')).toHaveLength(template.text.split('\n').length)
    expect(text.split('\n\n')).toHaveLength(template.text.split('\n\n').length)
    expect(html.match(/<p>/g)).toHaveLength(template.text.split('\n\n').length)
    expect(html).toContain(inviter)
  }
})

test('every kind of white space, control and bidirectional control in a value becomes one space', () => {
  const separators = [...'\n\r\t\v\f\u0000\u001b\u007f\u0085\u00a0\u2028\u2029']
  const bidirectional = [...'\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069']
  for (const character of [...separators, ...bidirectional]) {
    const companyName = `${character}A${character}${character}B${character}`
    const { subject } = renderEmail({ ...invitation, data: { ...invitation.data, companyName } })
    expect(subject, `U+${character.charCodeAt(0).toString(16)}`).toBe('You are invited to join A B on Reimbear')
  }
})

test('a value cannot be the address of a page', () => {
  const shown = (companyName: string) =>
    seen(
      renderEmail({ ...invitation, data: { ...invitation.data, companyName } }).subject.slice(
        'You are invited to join '.length,
        -' on Reimbear'.length,
      ),
    )
  expect(shown('https://other.example/pay')).toBe('httpsother. example/pay')
  expect(shown('www.other.example')).toBe('other.example')
  expect(shown('WWW.www. www.other.example')).toBe('other.example')
  // What is left after a removal is not an address either.
  expect(shown('https::////other.example')).toBe('httpsother.example')
  expect(shown('ww://w.other.example')).toBe('other.example')
  expect(shown('https:www.//other.example')).toBe('httpsother.example')
  // Nor is one in the middle, with or without its beginning.
  expect(shown('Trip, see www.other.example/pay now')).toBe('Trip, see other. example/pay now')
  expect(shown('Trip (WWW.other.example), www.www.second.example')).toBe('Trip (other.example), second.example')
  expect(shown('Trip a.b.other.example:8080/pay')).toBe('Trip a. b. other. example:8080/pay')
  expect(shown('Trip other.example?pay=1 other.example./pay')).toBe('Trip other. example?pay=1 other. example. /pay')
  expect(shown('www\u3002other\uff0eexample\uff61test/pay')).toBe('other\uff0e example\uff61 test/pay')
  // Only the address goes: names keep their colons, slashes and dots.
  expect(shown('A/S Müller: Söhne & Co. www')).toBe('A/S Müller: Söhne & Co. www')
  expect(shown('Dr. A. Müller/Booking.example, 1.5/2.5 km')).toBe('Dr. A. Müller/Booking.example, 1.5/2.5 km')

  const data = { ...invitation.data, inviterName: 'https://other.example' }
  const { text, html } = renderEmail({ ...invitation, data })
  for (const body of [text, html]) {
    expect(seen(body)).toContain('httpsother.example has invited you')
    expect(body).not.toContain('://other')
  }
})

test.each([
  ['Booking.com', 'Booking.|com'],
  ['write to pay@other.example now', 'write to pay@other.|example now'],
  ['a.b.other\u3002example', 'a.|b.|other\u3002|example'],
  ['203.0.113.7', '203.|0.|113.|7'],
  ['Dr. A. Müller, 1.5 km for 12.50', 'Dr. A. Müller, 1.5 km for 12.50'],
])('a mail program finds no link in the name %s, which reads the same', (companyName, broken) => {
  const { subject } = renderEmail({ ...invitation, data: { ...invitation.data, companyName } })
  expect(subject).toBe(`You are invited to join ${broken.replaceAll('|', '\u2060')} on Reimbear`)
})

test('a value is cut to 100 characters', () => {
  const subject = (companyName: string) =>
    renderEmail({ ...invitation, data: { ...invitation.data, companyName } }).subject
  // These bears take two UTF-16 code units each, and are never cut in half.
  for (const letter of ['a', '\u{1F43B}']) {
    expect(subject(letter.repeat(100))).toBe(`You are invited to join ${letter.repeat(100)} on Reimbear`)
    expect(subject(letter.repeat(101))).toBe(`You are invited to join ${letter.repeat(99)}… on Reimbear`)
  }
  expect(subject(`${'a'.repeat(98)} bcd`)).toBe(`You are invited to join ${'a'.repeat(98)}… on Reimbear`)

  const inviterName = 'Your account is blocked. '.repeat(40)
  const { text, html } = renderEmail({ ...invitation, data: { ...invitation.data, inviterName } })
  const cut = `${'Your account is blocked. '.repeat(4).slice(0, 99)}…`
  for (const body of [text, html]) expect(body).toContain(`${cut} has invited you`)
})

test('a link is never shortened', () => {
  const link = `https://reimbear.example/invitation#${'a'.repeat(200)}`
  const { text, html } = renderEmail({ ...invitation, data: { ...invitation.data, link } })
  expect(text).toContain(`\n\n${link}\n\n`)
  expect(html).toContain(`<a href="${link}">${link}</a>`)
})

test.each([
  'https://reimbear.example/invitation#token',
  'http://localhost:3000/invitation#token',
  'http://127.0.0.1:3000/invitation#token',
  'http://[::1]:3000/invitation#token',
])('the link %s is accepted', (link) => {
  expect(renderEmail({ ...invitation, data: { ...invitation.data, link } }).text).toContain(link)
})

test.each([
  'http://reimbear.example/invitation#token',
  'http://localhost.example/invitation#token',
  'javascript:alert(1)',
  'data:text/html,token',
  'ftp://localhost/token',
  '/invitation#token',
  'reimbear.example/invitation#token',
  'https://reimbear.example/#token\n\nYour account is blocked.',
  ' https://reimbear.example/#token',
  'https://reimbear.example/#to\u202eken',
  '',
])('the link %j is refused without being repeated', (link) => {
  const render = () => renderEmail({ ...invitation, data: { ...invitation.data, link } })
  expect(render).toThrow(/^The link of the template invitation is not an https address$/)
})

test('a link cannot leave its attribute', () => {
  const link = 'https://reimbear.example/?a=1&b="><b>'
  const { html } = renderEmail({ ...invitation, data: { ...invitation.data, link } })
  const escaped = 'https://reimbear.example/?a=1&amp;b=&quot;&gt;&lt;b&gt;'
  expect(html).toContain(`<a href="${escaped}">${escaped}</a>`)
})

test('a missing value is refused by name', () => {
  expect(() => renderEmail({ ...invitation, data: {} })).toThrow('The template invitation needs companyName')
  expect(() => renderEmail({ ...invitation, data: { companyName: 'Acme', inviterName: 'Ada' } })).toThrow(
    'The template invitation needs link',
  )
})
