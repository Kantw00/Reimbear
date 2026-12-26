import { setTimeout as sleep } from 'node:timers/promises'
import { Secret, TOTP } from 'otpauth'

/** The last code that was given for each secret. The server takes a code once. */
const given = new Map<string, string>()

/** The code that an authenticator app shows for a secret. When it was given before, waits for the next one. */
export async function nextCode(secret: string): Promise<string> {
  const app = new TOTP({ secret: Secret.fromBase32(secret) })
  if (app.generate() === given.get(secret)) await sleep(app.remaining() + 100)
  const code = app.generate()
  given.set(secret, code)
  return code
}
