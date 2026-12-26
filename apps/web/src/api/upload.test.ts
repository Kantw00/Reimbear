import { beforeEach, expect, test, vi } from 'vitest'
import { mockUploads } from '../../test/upload-mock.ts'
import { onRefusal, setCompanyId, setUserId } from './client.ts'
import { codeOf } from './errors.ts'
import { mediaTypeOf, uploadReceipt } from './upload.ts'

const photo = (name = 'lunch.jpg', type = 'image/jpeg') => new File(['a photo'], name, { type })
const ANSWER = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', sameFileAs: null }

beforeEach(() => setUserId(null))

test('a receipt is sent as it is, with its name, for the company of the tab', async () => {
  setCompanyId('a-company')
  const uploads = mockUploads()
  const file = photo('déjeuner & café.jpg')
  const sent = uploadReceipt(file)
  const [upload] = uploads
  expect(upload).toMatchObject({ method: 'POST', body: file })
  expect(upload?.url.pathname).toBe('/api/receipts')
  expect(upload?.url.searchParams.get('name')).toBe('déjeuner & café.jpg')
  expect(upload?.url.searchParams.get('id')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
  expect(upload?.headers).toEqual({ 'content-type': 'image/jpeg', 'x-company-id': 'a-company' })

  upload?.answer(201, { ...ANSWER, sameFileAs: 'another' })
  expect(await sent).toEqual({ ...ANSWER, sameFileAs: 'another' })
})

test('a receipt says whose page it comes from, and is not given to the next person', async () => {
  setUserId('ada')
  const uploads = mockUploads()
  const sent = uploadReceipt(photo())
  expect(uploads[0]?.headers).toMatchObject({ 'x-user-id': 'ada' })
  setUserId('bob')
  uploads[0]?.answer(201, ANSWER)
  await expect(sent).rejects.toMatchObject({ code: 'SESSION_CHANGED' })
})

test('it tells how much has left', async () => {
  const uploads = mockUploads()
  const onProgress = vi.fn()
  const sent = uploadReceipt(photo(), { onProgress })
  uploads[0]?.progress(5, 20)
  uploads[0]?.progress(20, 20)
  uploads[0]?.answer(201, ANSWER)
  await sent
  expect(onProgress.mock.calls).toEqual([[0.25], [1]])
})

test('an upload that fails can be sent again, and makes one receipt', async () => {
  const uploads = mockUploads()
  const file = photo()
  const first = uploadReceipt(file)
  // The server may have it: only the answer was lost.
  uploads[0]?.fail()
  await expect(first).rejects.toMatchObject({ code: 'UNKNOWN' })

  const second = uploadReceipt(file)
  uploads[1]?.answer(200, ANSWER)
  expect(await second).toEqual(ANSWER)
  const [one, two] = uploads.map((upload) => upload.url.searchParams.get('id'))
  expect(two).toBe(one)

  // It arrived. Sending the file once more is another receipt, and so is another file.
  void uploadReceipt(file)
  void uploadReceipt(photo())
  expect(new Set(uploads.map((upload) => upload.url.searchParams.get('id'))).size).toBe(3)
})

test('an id that is taken is not tried twice', async () => {
  const uploads = mockUploads()
  const file = photo()
  const first = uploadReceipt(file)
  uploads[0]?.answer(409, { code: 'ID_ALREADY_USED' })
  await expect(first).rejects.toMatchObject({ code: 'ID_ALREADY_USED' })
  void uploadReceipt(file)
  expect(uploads[1]?.url.searchParams.get('id')).not.toBe(uploads[0]?.url.searchParams.get('id'))
})

test('a refusal has its code, and the app hears of it as of any other', async () => {
  setCompanyId('a-company')
  const heard = vi.fn()
  const stop = onRefusal(heard)
  const uploads = mockUploads()
  const sent = uploadReceipt(photo())
  uploads[0]?.answer(401, { code: 'UNAUTHENTICATED' })
  const error = await sent.catch((reason: unknown) => reason)
  stop()
  expect(codeOf(error)).toBe('UNAUTHENTICATED')
  expect(heard).toHaveBeenCalledExactlyOnceWith({
    code: 'UNAUTHENTICATED',
    path: '/api/receipts',
    companyId: 'a-company',
  })
})

test.each([
  ['the page of a proxy that refuses it', 413, '<h1>Too large</h1>'],
  ['the page of a proxy that accepts it', 200, '<h1>Welcome</h1>'],
])('%s is a failure', async (_, status, page) => {
  const uploads = mockUploads()
  const sent = uploadReceipt(photo())
  uploads[0]?.answer(status, page)
  await expect(sent).rejects.toMatchObject({ code: 'UNKNOWN' })
})

test('an upload can be stopped, before and after it starts', async () => {
  const uploads = mockUploads()
  const control = new AbortController()
  const sent = uploadReceipt(photo(), { signal: control.signal })
  control.abort()
  await expect(sent).rejects.toBe(control.signal.reason)
  expect(uploads[0]?.aborted).toBe(true)

  await expect(uploadReceipt(photo(), { signal: control.signal })).rejects.toBe(control.signal.reason)
  expect(uploads).toHaveLength(1)
})

test('the type of a file is what the browser says, or what its name says', () => {
  expect(mediaTypeOf(photo())).toBe('image/jpeg')
  expect(mediaTypeOf(photo('IMG_1.HEIC', ''))).toBe('image/heic')
  expect(mediaTypeOf(photo('invoice.PDF', ''))).toBe('application/pdf')
  expect(mediaTypeOf(photo('notes', ''))).toBe('application/octet-stream')
  expect(mediaTypeOf(photo('a.toString', ''))).toBe('application/octet-stream')
})
