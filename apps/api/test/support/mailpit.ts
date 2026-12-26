import { GenericContainer, Wait } from 'testcontainers'
import { useLocalDockerSocket } from './docker.ts'
import { MAILPIT_IMAGE } from './images.ts'

const SMTP_PORT = 1025
const API_PORT = 8025

/** What the tests ask about the emails that Mailpit received. Every answer is for one exact address. */
export type Mailbox = {
  count(to: string): Promise<number>
  /** The newest first. */
  subjectsFor(to: string): Promise<string[]>
  /** The text of the newest email. Refuses when there is none. */
  latestTextFor(to: string): Promise<string>
  /** The text of every email, the newest first. */
  textsFor(to: string): Promise<string[]>
  /** Removes every email, whoever it was for. Test files run side by side: never call it on the server they share. */
  clear(): Promise<void>
}

/** Starts a mail server that delivers nothing and shows what it received through an API. */
export async function startMailpit(): Promise<{ smtpUrl: string; apiUrl: string; stop(): Promise<void> }> {
  useLocalDockerSocket()
  const container = await new GenericContainer(MAILPIT_IMAGE)
    .withEnvironment({ MP_DISABLE_VERSION_CHECK: 'true' })
    .withExposedPorts(SMTP_PORT, API_PORT)
    .withWaitStrategy(Wait.forHttp('/readyz', API_PORT))
    .start()
  const host = container.getHost()
  return {
    smtpUrl: `smtp://${host}:${container.getMappedPort(SMTP_PORT)}`,
    apiUrl: `http://${host}:${container.getMappedPort(API_PORT)}`,
    stop: async () => {
      await container.stop()
    },
  }
}

type Summary = { ID: string; Subject: string; To: { Address: string }[] }

export function mailboxAt(apiUrl: string): Mailbox {
  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${apiUrl}/api/v1/${path}`, init)
    if (!response.ok) throw new Error(`Mailpit answered ${response.status}`)
    return response
  }
  const messagesFor = async (to: string): Promise<Summary[]> => {
    const query = new URLSearchParams({ query: `to:"${to}"`, limit: '500' })
    const { messages } = (await (await call(`search?${query}`)).json()) as { messages: Summary[] }
    // Mailpit looks for the address anywhere in the recipients, so it also finds longer addresses that hold it.
    return messages.filter((message) => message.To.some(({ Address }) => Address === to))
  }
  const textOf = async ({ ID }: Summary) => {
    const { Text } = (await (await call(`message/${ID}`)).json()) as { Text: string }
    return Text.replaceAll('\r\n', '\n').trim()
  }
  return {
    count: async (to) => (await messagesFor(to)).length,
    subjectsFor: async (to) => (await messagesFor(to)).map((message) => message.Subject),
    latestTextFor: async (to) => {
      const [latest] = await messagesFor(to)
      if (!latest) throw new Error(`No email for ${to}`)
      return textOf(latest)
    },
    textsFor: async (to) => Promise.all((await messagesFor(to)).map(textOf)),
    clear: async () => {
      await call('messages', { method: 'DELETE' })
    },
  }
}
