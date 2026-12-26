import { createTransport } from 'nodemailer'
import { parseEmail } from '../auth/email-address.ts'
import type { NoticeKind, OtherEmail } from '../notices/kinds.ts'
import { renderEmail } from './render.ts'
import { readSmtpUrl, type SmtpServer } from './smtp-url.ts'

export type Locale = 'en' | 'fr' | 'de' | 'it'

export type EmailTemplate =
  | 'invitation'
  | 'verify-email'
  | 'reset-password'
  | 'password-changed'
  | 'second-factor-changed'
  | 'sso-linked'
  | 'sso-stopped'
  | 'use-company-sign-in'
  | 'alert-admin-added'
  | 'alert-admin-removed'
  | 'alert-sso-changed'
  | 'alert-emergency-access'
  | 'alert-repeated-failures'
  | NoticeKind
  | OtherEmail

/** The emails about an account: somebody waits for them, or has to know at once. The type leaves none out. */
const ACCOUNT_EMAILS: Record<Exclude<EmailTemplate, NoticeKind | OtherEmail>, true> = {
  invitation: true,
  'verify-email': true,
  'reset-password': true,
  'password-changed': true,
  'second-factor-changed': true,
  'sso-linked': true,
  'sso-stopped': true,
  'use-company-sign-in': true,
  'alert-admin-added': true,
  'alert-admin-removed': true,
  'alert-sso-changed': true,
  'alert-emergency-access': true,
  'alert-repeated-failures': true,
}

/** Whether an email leaves before the notices, however many of those wait. */
export function isUrgent({ template }: Pick<EmailMessage, 'template'>): boolean {
  return Object.hasOwn(ACCOUNT_EMAILS, template)
}

export type EmailMessage = {
  to: string
  locale: Locale
  template: EmailTemplate
  /** The value of each placeholder of the template. */
  data: Record<string, string>
  /** The company that the email is about, when it is about one. */
  companyId?: string
}

export type Mailer = {
  /**
   * Hands the message to the mail server. When that fails, the error can name the recipient: store or log its
   * `code`, never its message.
   */
  send(message: EmailMessage): Promise<void>
  close(): void
}

/**
 * How long the mail server may take to accept the connection, to greet, and to answer each command. Without these
 * limits a server that goes silent would hold a sending for ten minutes.
 */
const TIME_LIMIT_MS = 30_000

/**
 * How long a sending may take in all. The limit above only measures silence, and a server that says a little now and
 * then never reaches it. The job of an email is given to another worker after 120 seconds, so a sending that lasted
 * longer would be made twice.
 */
const SENDING_LIMIT_MS = 90_000

/** Makes a mailer for a mail server, given as `SMTP_URL`. Nothing is sent, and no connection opened, before `send`. */
export function createMailer(smtpUrl: string, mailFrom: string, options: { sendingLimitMs?: number } = {}): Mailer {
  const transport = createTransport({
    ...mailServer(smtpUrl),
    connectionTimeout: TIME_LIMIT_MS,
    greetingTimeout: TIME_LIMIT_MS,
    socketTimeout: TIME_LIMIT_MS,
  })
  return {
    send: async (message) => {
      await transport.sendMail({
        from: mailFrom,
        to: recipient(message.to),
        ...renderEmail(message),
        // Closes the connection as well.
        signal: AbortSignal.timeout(options.sendingLimitMs ?? SENDING_LIMIT_MS),
      })
    },
    close: () => transport.close(),
  }
}

/**
 * Gives the recipient to the mail library as one address. The library reads a text as a list, so what looks like one
 * recipient could send the link of an email to two people.
 */
function recipient(to: string): { name: string; address: string } {
  if (parseEmail(to)?.address !== to) {
    throw Object.assign(new Error('The recipient is not one email address'), { code: 'INVALID_RECIPIENT' })
  }
  return { name: '', address: to }
}

/**
 * Whether the mail server refused the recipient for good, with an answer of the 5xx kind. An error about the sender, the
 * sign-in or the message says nothing about the address, and can end when somebody corrects the settings.
 */
export function isRecipientRefused(error: unknown): boolean {
  const { command, responseCode } = (error ?? {}) as { command?: unknown; responseCode?: unknown }
  return command === 'RCPT TO' && typeof responseCode === 'number' && responseCode >= 500 && responseCode < 600
}

function mailServer(smtpUrl: string): SmtpServer {
  try {
    return readSmtpUrl(smtpUrl)
  } catch (error) {
    throw new Error(`SMTP_URL ${error instanceof Error ? error.message : 'cannot be read'}`)
  }
}
