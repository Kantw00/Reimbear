import { type ChildProcessByStdio, spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { extname, join, sep } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { frameReader, type Rendered, type RenderJob, readAnswer, writeJob } from './protocol.ts'

export type { AcceptedType, Rendered, RenderJob } from './protocol.ts'
export { sniffType } from './protocol.ts'

export type Renderer = {
  /**
   * Opens a file and draws its pages. It answers for every file: a file that breaks the process that opens it is
   * `crashed`. The answer is `away` when nothing is known of the file: no process could be started for it, the service
   * gave no answer, or the signal was aborted, which kills the process.
   */
  render(job: RenderJob, bytes: Buffer, signal?: AbortSignal): Promise<Rendered>
  /** Kills what is running. Every file that waits, and every later one, is answered `away`. */
  stop(): Promise<void>
}

export type RendererOptions = {
  /** The Unix socket of the preview service. Null: files are opened in a child of this process. */
  socket: string | null
  /** How long opening one file may take. */
  timeoutMs?: number
  /** The program of the child. Tests put another one in its place. */
  worker?: string
}

const TIMEOUT_MS = 30_000

/** What the service gets on top, to say itself that a file took too long. */
const SERVICE_MARGIN_MS = 5_000

/** This folder holds TypeScript when it runs from source, and JavaScript once built. */
const extension = extname(import.meta.filename)
const WORKER = join(import.meta.dirname, `worker${extension}`)
const PROTOCOL = join(import.meta.dirname, `protocol${extension}`)

/**
 * One file is opened at a time for each kind of job, in the order they came. The two kinds do not wait for each
 * other, so that a look never waits behind receipts.
 */
export function createRenderer({ socket, timeoutMs = TIMEOUT_MS, worker = WORKER }: RendererOptions): Renderer {
  const stopped = new AbortController()
  const last: Record<RenderJob['kind'], Promise<unknown>> = { receipt: Promise.resolve(), image: Promise.resolve() }

  async function open(job: RenderJob, bytes: Buffer, signal: AbortSignal): Promise<Rendered> {
    if (signal.aborted) return { ok: false, reason: 'away' }
    return socket === null
      ? await openInChild(worker, { job, bytes, signal, timeoutMs })
      : await openInService(socket, { job, bytes, signal, timeoutMs: timeoutMs + SERVICE_MARGIN_MS })
  }

  return {
    render(job, bytes, signal) {
      const signals = signal === undefined ? stopped.signal : AbortSignal.any([stopped.signal, signal])
      const turn = last[job.kind].then(() => open(job, bytes, signals))
      last[job.kind] = turn.catch(() => {})
      return turn
    },
    async stop() {
      stopped.abort()
      await Promise.all(Object.values(last))
    },
  }
}

type Task = { job: RenderJob; bytes: Buffer; signal: AbortSignal; timeoutMs: number }

async function openInChild(worker: string, task: Task): Promise<Rendered> {
  let child: ReturnType<typeof spawnWorker>
  try {
    child = spawnWorker(worker)
  } catch {
    return { ok: false, reason: 'away' }
  }
  const gone = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  })
  // Without a free file descriptor, Node.js reports the error later and returns a child that has no pipes.
  if (!child.stdin || !child.stdout) {
    await gone
    return { ok: false, reason: 'away' }
  }
  const rendered = await exchange(task, child.stdin, child.stdout, {
    hangUp: () => {
      child.kill('SIGKILL')
      child.stdout.destroy()
    },
    noAnswer: (late) => (late ? 'timeout' : 'crashed'),
  })
  await gone
  return rendered
}

async function openInService(socket: string, task: Task): Promise<Rendered> {
  const connection = createConnection(socket)
  return await exchange(task, connection, connection, {
    hangUp: () => connection.destroy(),
    // It says itself that a file took too long, or broke the process that opened it.
    noAnswer: () => 'away',
  })
}

type Ending = {
  hangUp: () => void
  /** What the file is told to be when no answer came that can be read, in time or not. */
  noAnswer: (late: boolean) => Extract<Rendered, { ok: false }>['reason']
}

/** Sends the file, waits for the answer, and hangs up whatever happened. */
async function exchange(
  task: Task,
  input: Writable,
  output: Readable,
  { hangUp, noAnswer }: Ending,
): Promise<Rendered> {
  let late = false
  const timer = setTimeout(() => {
    late = true
    hangUp()
  }, task.timeoutMs)
  task.signal.addEventListener('abort', hangUp)
  // A broken pipe shows in the answer, which then never comes.
  input.on('error', () => {})
  try {
    writeJob(input, task.job, task.bytes)
    return await readAnswer(frameReader(output), task.job)
  } catch {
    return { ok: false, reason: task.signal.aborted ? 'away' : noAnswer(late) }
  } finally {
    clearTimeout(timer)
    task.signal.removeEventListener('abort', hangUp)
    hangUp()
  }
}

/**
 * Starts the process that opens one file: an empty environment, no network, no other process, and no file but its own
 * code and libraries. These limits are those of Node.js, and native code that was taken over is not held by them. The
 * container is there for that.
 */
export function spawnWorker(worker: string): ChildProcessByStdio<Writable, Readable, null> {
  const { entries, folders } = findLibraries()
  const readable = [worker, PROTOCOL, ...folders].map((path) => `--allow-fs-read=${path}`)
  const child = spawn(process.execPath, ['--permission', '--allow-addons', ...readable, worker, ...entries], {
    env: {},
    // What a library prints about a file could hold what is in the file, so it is not logged.
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  if (process.platform === 'linux' && child.pid !== undefined) {
    try {
      // When memory runs out, the kernel kills this child first, and not its parent.
      writeFileSync(`/proc/${child.pid}/oom_score_adj`, '1000')
    } catch {
      // It has ended already, or the kernel does not offer this. The file is opened all the same.
    }
  }
  return child
}

type Libraries = { entries: string[]; folders: string[] }

let libraries: Libraries | undefined

/** Where the two libraries are: the files to import, and every folder that importing them reads. */
function findLibraries(): Libraries {
  if (libraries === undefined) {
    const names = ['sharp', '@hyzyla/pdfium']
    const entries = names.map((name) => realpathSync(fileURLToPath(import.meta.resolve(name))))
    const folders = new Set<string>()
    for (const [index, entry] of entries.entries()) {
      const name = names[index] as string
      const siblings = entry.slice(0, entry.lastIndexOf(join(sep, 'node_modules', name, sep)))
      addFolders(name, join(siblings, 'node_modules'), folders)
    }
    libraries = { entries, folders: [...folders] }
  }
  return libraries
}

/**
 * Adds the folder of a package and those of all that it needs. A package manager may put a link where the package is
 * looked up and its files elsewhere, so both are added: the child needs the two.
 */
function addFolders(name: string, siblings: string, folders: Set<string>): void {
  const link = join(siblings, ...name.split('/'))
  // The packages made for other systems are named and not installed.
  if (folders.has(link) || !existsSync(link)) return
  const folder = realpathSync(link)
  folders.add(link).add(folder)
  const needs = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    optionalDependencies?: Record<string, string>
  }
  for (const need of Object.keys({ ...needs.dependencies, ...needs.optionalDependencies })) {
    addFolders(need, folder.slice(0, -name.length - 1), folders)
  }
}
