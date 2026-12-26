import type { Client } from 'openapi-fetch'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, inCompany } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { mediaTypeOf } from '../../../api/upload.ts'
import { type AssetKind, type LookAssets, loadImage } from '../../../theme/publishedLook.ts'

const MAX_SIZE = 2_000_000

/** A generated type says nothing of the bytes, so the route that takes an image is described here. */
type UploadRoute = {
  '/api/look/assets': {
    post: {
      parameters: { query: { kind: AssetKind } }
      requestBody: { content: { 'application/octet-stream': ArrayBuffer } }
      responses: { 201: { content: { 'application/json': { id: string } } } }
    }
  }
}

/** Sends an image of a company for its place. Gives its id, or the code of the refusal. */
async function sendImage(company: string, kind: AssetKind, file: File): Promise<{ id: string } | { code: string }> {
  // The server says the same, but a connection that it closes on a large file does not always bring its words.
  if (file.size > MAX_SIZE) return { code: 'BODY_TOO_LARGE' }
  // The file may be gone since it was chosen.
  const bytes = await file.arrayBuffer().catch(() => null)
  if (bytes === null) return { code: 'UNKNOWN' }
  const { data, error } = await (api as unknown as Client<UploadRoute>).POST('/api/look/assets', {
    params: { query: { kind } },
    // The company may be another one by the time the file is read.
    headers: { ...inCompany(company), 'Content-Type': mediaTypeOf(file) },
    body: bytes,
    bodySerializer: (body) => body,
  })
  return data ?? { code: codeOf(error) }
}

export type Picture = {
  id: string
  /** Undefined while the image is on its way, null when it cannot be shown. */
  address: string | null | undefined
}

/** What each place holds, and what happens there. */
export type Place = { picture: Picture | null; sending: boolean; code: string | null }

const KINDS = ['logo-light', 'logo-dark', 'icon', 'welcome'] as const satisfies AssetKind[]

const eachKind = <Value>(value: (kind: AssetKind) => Value) =>
  Object.fromEntries(KINDS.map((kind) => [kind, value(kind)])) as Record<AssetKind, Value>

/**
 * The images of the look that is being prepared. The server shows only those that are published: one that was just sent
 * is shown from the file of the person.
 */
export function usePictures(company: string, assets: LookAssets) {
  const [places, setPlaces] = useState<Record<AssetKind, Place>>(() =>
    eachKind((kind) => {
      const id = assets[kind]
      return { picture: id === null ? null : { id, address: undefined }, sending: false, code: null }
    }),
  )
  const change = useCallback(
    (kind: AssetKind, next: (now: Place) => Partial<Place>) =>
      setPlaces((now) => ({ ...now, [kind]: { ...now[kind], ...next(now[kind]) } })),
    [],
  )

  /** The addresses to release when the page is left, or null once it is. */
  const addresses = useRef<string[] | null>(null)
  const start = useRef(assets)
  useEffect(() => {
    const held: string[] = []
    addresses.current = held
    let hasLeft = false
    for (const kind of KINDS) {
      const id = start.current[kind]
      if (id === null) continue
      void loadImage(company, id).then((address) => {
        if (address !== null && hasLeft) URL.revokeObjectURL(address)
        if (hasLeft) return
        if (address !== null) held.push(address)
        change(kind, ({ picture }) => ({ picture: picture?.id === id ? { id, address } : picture }))
      })
    }
    return () => {
      hasLeft = true
      addresses.current = null
      for (const address of held) URL.revokeObjectURL(address)
    }
  }, [company, change])

  async function send(kind: AssetKind, file: File) {
    change(kind, () => ({ sending: true, code: null }))
    const answer = await sendImage(company, kind, file)
    if ('code' in answer) {
      change(kind, () => ({ sending: false, code: answer.code }))
      return
    }
    if (addresses.current === null) return
    const address = URL.createObjectURL(file)
    addresses.current.push(address)
    change(kind, () => ({ sending: false, picture: { id: answer.id, address } }))
  }

  return {
    places,
    /** The ids, as a look holds them. */
    assets: eachKind((kind) => places[kind].picture?.id ?? null),
    isSending: KINDS.some((kind) => places[kind].sending),
    send,
    remove: (kind: AssetKind) => change(kind, () => ({ picture: null, code: null })),
  }
}
