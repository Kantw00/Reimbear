// The part of yazl that is used here: the library brings no types.
declare module 'yazl' {
  import type { EventEmitter } from 'node:events'
  import type { Readable } from 'node:stream'

  type EntryOptions = { mtime?: Date; compress?: boolean; size?: number }

  export class ZipFile extends EventEmitter {
    readonly outputStream: Readable
    addBuffer(content: Buffer, name: string, options: EntryOptions): void
    /** `open` is called when the entries before this one are written. */
    addReadStreamLazy(
      name: string,
      options: EntryOptions,
      open: (done: (error: Error | null, content?: Readable) => void) => void,
    ): void
    end(): void
  }
}
