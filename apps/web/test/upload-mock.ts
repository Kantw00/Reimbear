import { onTestFinished, vi } from 'vitest'

type Upload = {
  method: string
  /** The address, with its query. */
  url: URL
  headers: Record<string, string>
  body: unknown
  aborted: boolean
  /** Says how much of the file has left. */
  progress: (loaded: number, total: number) => void
  answer: (status: number, body: unknown) => void
  /** The connection breaks. */
  fail: () => void
}

/**
 * Stands in for the requests that send a file, which do not go through `fetch`: the browser tells how far they are
 * only for the older kind of request. The test answers each upload itself.
 */
export function mockUploads(): Upload[] {
  const uploads: Upload[] = []

  class FakeRequest extends EventTarget {
    upload = new EventTarget()
    status = 0
    responseText = ''
    #sent: Upload | undefined
    #opened = { method: '', url: '' }
    #headers: Record<string, string> = {}

    open(method: string, url: string) {
      this.#opened = { method, url }
    }

    setRequestHeader(name: string, value: string) {
      this.#headers[name.toLowerCase()] = value
    }

    send(body: unknown) {
      const { method, url } = this.#opened
      this.#sent = {
        method,
        url: new URL(url, window.location.origin),
        headers: this.#headers,
        body,
        aborted: false,
        progress: (loaded, total) =>
          this.upload.dispatchEvent(new ProgressEvent('progress', { lengthComputable: true, loaded, total })),
        answer: (status, answer) => {
          this.status = status
          this.responseText = typeof answer === 'string' ? answer : JSON.stringify(answer)
          this.dispatchEvent(new Event('load'))
        },
        fail: () => this.dispatchEvent(new Event('error')),
      }
      uploads.push(this.#sent)
    }

    abort() {
      if (this.#sent) this.#sent.aborted = true
      this.dispatchEvent(new Event('abort'))
    }
  }

  vi.stubGlobal('XMLHttpRequest', FakeRequest)
  onTestFinished(() => void vi.unstubAllGlobals())
  return uploads
}
