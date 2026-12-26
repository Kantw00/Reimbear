import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { deriveKey } from '../crypto/secrets.ts'

// Authenticates a part of a backup, which is read from standard input: the dump of the database, or the archive of the
// files that goes with it. Both are encrypted for a public key, so anyone who has that key can make a file that
// decrypts. Only this installation can make the MAC that goes with it.
//
//   backup-mac.js                  prints the MAC, in hexadecimal
//   backup-mac.js --verify <mac>   prints nothing, and fails unless the MAC is that of what is read
//
//   --dump <sha256>   what is read is the archive of the files. Its MAC covers the SHA-256 of the encrypted dump that it
//                     was made with, so that the files of one day are not restored with the database of another
//   --sha256          also prints the SHA-256 of what is read, on a line of its own

const SECRET_KEY_FORMAT = /^[A-Za-z0-9+/]{43}=$/
const DIGEST_FORMAT = /^[0-9a-f]{64}$/
const USAGE = 'Usage: backup-mac.js [--sha256] [--dump <sha256>] [--verify <mac>]'

/** What went wrong, in one line for the operator. */
class Refusal extends Error {}

type Arguments = { dump?: string | undefined; sha256?: boolean | undefined; verify?: string | undefined }

function readArguments(args: string[]): Arguments {
  let values: Arguments
  try {
    const options = { dump: { type: 'string' }, sha256: { type: 'boolean' }, verify: { type: 'string' } } as const
    values = parseArgs({ args, options }).values
  } catch {
    throw new Refusal(USAGE)
  }
  if (values.dump !== undefined && !DIGEST_FORMAT.test(values.dump)) throw new Refusal(USAGE)
  return values
}

/** The key for backups. No message repeats the path of the file or what is in it. */
function readBackupKey(path: string | undefined): Buffer {
  if (!path) throw new Refusal('SECRET_KEY_FILE is required')
  let content: string
  try {
    content = readFileSync(path, 'utf8')
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : ''
    throw new Refusal(`SECRET_KEY_FILE cannot be read${code}`)
  }
  const secretKey = content.replace(/\r?\n$/, '')
  if (!SECRET_KEY_FORMAT.test(secretKey)) throw new Refusal('SECRET_KEY_FILE must hold 32 bytes, base64 encoded')
  return deriveKey(Buffer.from(secretKey, 'base64'), 'backup-auth')
}

try {
  const { dump, sha256, verify } = readArguments(process.argv.slice(2))
  const hmac = createHmac('sha256', readBackupKey(process.env.SECRET_KEY_FILE))
  // What is encrypted with age starts with its name, so the MAC of an archive is never that of a dump.
  if (dump !== undefined) hmac.update(`files of ${dump}\n`)
  const hash = createHash('sha256')
  for await (const chunk of process.stdin) {
    hmac.update(chunk)
    if (sha256) hash.update(chunk)
  }
  const mac = hmac.digest()
  if (verify === undefined) {
    process.stdout.write(`${mac.toString('hex')}\n`)
  } else if (!DIGEST_FORMAT.test(verify) || !timingSafeEqual(Buffer.from(verify, 'hex'), mac)) {
    throw new Refusal(
      dump === undefined
        ? 'The backup does not match its .mac file'
        : 'The files do not match their .mac file, or belong to another dump',
    )
  }
  if (sha256) process.stdout.write(`${hash.digest('hex')}\n`)
} catch (error) {
  if (!(error instanceof Refusal)) throw error
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
