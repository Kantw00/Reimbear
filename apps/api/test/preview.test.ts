import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { type AcceptedType, type Rendered, sniffType, writeAnswer } from '../src/preview/protocol.ts'
import { createRenderer, type Renderer, spawnWorker } from '../src/preview/render.ts'
import { startService } from '../src/preview/service.ts'
import { HTML, HTML_AS_PNG, pdf, photoWithPlace, plainPng, truncatedJpeg, ZEROS } from './support/hostile-files.ts'

// The real location, because the child may read only the paths it is given.
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'preview-')))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const LOGO = { kind: 'image', mediaType: 'image/png', maxWidth: 100, maxHeight: 50 } as const
const receipt = (mediaType: AcceptedType) => ({ kind: 'receipt', mediaType }) as const

/** Takes the place of the worker: it hangs, dies, or answers with exactly the bytes of the file it was given. */
const PUPPET = join(folder, 'puppet.mjs')
const PROTOCOL = pathToFileURL(join(import.meta.dirname, '../src/preview/protocol.ts')).href
writeFileSync(
  PUPPET,
  `import { frameReader, readJob } from ${JSON.stringify(PROTOCOL)}
const { bytes } = await readJob(frameReader(process.stdin))
if (bytes.equals(Buffer.from('hang'))) setInterval(() => {}, 1000)
else if (bytes.equals(Buffer.from('crash'))) process.kill(process.pid, 'SIGKILL')
else process.stdout.write(bytes, () => process.exit())
`,
)
const HANG = Buffer.from('hang')
const CRASH = Buffer.from('crash')

/** An answer as the puppet will send it. */
async function answer(rendered: Rendered): Promise<Buffer> {
  const stream = new PassThrough()
  writeAnswer(stream, rendered)
  stream.end()
  return Buffer.concat(await stream.toArray())
}

const page = (bytes: Buffer) => ({ bytes, width: 1, height: 1 })
const pages = (...all: Buffer[]): Rendered => ({ ok: true, pages: all.map(page), pageCount: all.length })

function puppetsAlive(): number {
  const processes = execFileSync('ps', ['-A', '-o', 'args'], { encoding: 'utf8', maxBuffer: 50_000_000 })
  return processes.split('\n').filter((line) => line.includes(PUPPET)).length
}

async function colourAt(image: Buffer, left: number, top: number): Promise<number[]> {
  const pixel = sharp(image).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw()
  return [...(await pixel.toBuffer())]
}

const near = (colour: number[]) => colour.map((value) => expect.closeTo(value, -1.3))

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

type Options = { timeoutMs?: number; worker?: string }

function childRenderer(options: Options = {}): Promise<Renderer> {
  const renderer = createRenderer({ socket: null, ...options })
  cleanups.push(() => renderer.stop())
  return Promise.resolve(renderer)
}

async function socketRenderer(options: Options = {}): Promise<Renderer> {
  const socket = join(folder, 'preview.sock')
  const service = await startService({ socket, ...options })
  cleanups.push(() => service.stop())
  const renderer = createRenderer({ socket })
  cleanups.push(() => renderer.stop())
  return renderer
}

describe('what the first bytes say', () => {
  test.each([
    ['ffd8ffe000104a464946', 'image/jpeg'],
    ['89504e470d0a1a0a0000000d', 'image/png'],
    [Buffer.from('RIFF\x10\0\0\0WEBPVP8 ', 'latin1').toString('hex'), 'image/webp'],
    [Buffer.from('%PDF-1.7\n').toString('hex'), 'application/pdf'],
    [Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1').toString('hex'), 'heic'],
    [Buffer.from('\0\0\0\x18ftypmif1\0\0\0\0', 'latin1').toString('hex'), 'heic'],
    [Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0', 'latin1').toString('hex'), null],
    [Buffer.from('RIFF\x10\0\0\0WAVEfmt ', 'latin1').toString('hex'), null],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('hex'), null],
    [HTML.toString('hex'), null],
    ['ffd8', null],
    ['', null],
  ])('%s is %s', (head, type) => {
    expect(sniffType(Buffer.from(head, 'hex'))).toBe(type)
  })
})

describe.each([
  ['a child of its own', childRenderer],
  ['the service behind the socket', socketRenderer],
])('with %s', (_name, start) => {
  test('a photo comes out upright, without the place where it was taken', async () => {
    const photo = await photoWithPlace()
    const before = await sharp(photo).metadata()
    expect(before).toMatchObject({ width: 400, height: 200, orientation: 6 })
    expect(before.exif?.includes(Buffer.from([0, 0, 0, 46, 0, 0, 0, 1]))).toBe(true)

    const rendered = await (await start()).render(receipt('image/jpeg'), photo)
    if (!rendered.ok) throw new Error(rendered.reason)
    expect(rendered.pageCount).toBe(1)
    const [only] = rendered.pages
    if (only === undefined) throw new Error('No page')
    expect(only).toMatchObject({ width: 200, height: 400 })
    expect(await colourAt(only.bytes, 100, 50)).toEqual(near([255, 0, 0]))
    expect(await colourAt(only.bytes, 100, 350)).toEqual(near([0, 0, 255]))
    const after = await sharp(only.bytes).metadata()
    expect(after.format).toBe('webp')
    expect([after.exif, after.xmp, after.iptc, after.icc, after.orientation]).toEqual(Array(5).fill(undefined))
  })

  test('the three pages of a PDF come out in order, 2,000 pixels on their long side', async () => {
    const file = pdf([
      { width: 200, height: 400, colour: [1, 0, 0] },
      { width: 400, height: 200, colour: [0, 1, 0] },
      { width: 300, height: 300, colour: [0, 0, 1] },
    ])
    const rendered = await (await start()).render(receipt('application/pdf'), file)
    if (!rendered.ok) throw new Error(rendered.reason)
    expect(rendered.pageCount).toBe(3)
    expect(rendered.pages.map(({ width, height }) => [width, height])).toEqual([
      [1000, 2000],
      [2000, 1000],
      [2000, 2000],
    ])
    const colours = await Promise.all(rendered.pages.map(({ bytes }) => colourAt(bytes, 500, 500)))
    expect(colours).toEqual([near([255, 0, 0]), near([0, 255, 0]), near([0, 0, 255])])
  })

  test('a look becomes a PNG within the size asked for, and keeps its transparency', async () => {
    const logo = await sharp({ create: { width: 400, height: 400, channels: 4, background: '#ff000080' } })
      .webp()
      .toBuffer()
    const rendered = await (await start()).render({ ...LOGO, mediaType: 'image/webp' }, logo)
    if (!rendered.ok) throw new Error(rendered.reason)
    expect(rendered.pages).toHaveLength(1)
    expect(rendered.pages[0]).toMatchObject({ width: 50, height: 50 })
    expect(await sharp(rendered.pages[0]?.bytes).metadata()).toMatchObject({ format: 'png', hasAlpha: true })
  })

  test('files that cannot be shown each get their reason', async () => {
    const renderer = await start()
    const bomb = await plainPng(10_000, 6_000)
    expect(bomb.length).toBeLessThan(300_000)
    const reasonOf = async (type: AcceptedType, bytes: Buffer) => {
      const rendered = await renderer.render(receipt(type), bytes)
      return rendered.ok ? 'shown' : rendered.reason
    }
    expect(await reasonOf('image/png', bomb)).toBe('too-many-pixels')
    expect(await reasonOf('application/pdf', pdf([{ width: 10, height: 10 }], { password: 'open sesame' }))).toBe(
      'password',
    )
    expect(await reasonOf('image/jpeg', await truncatedJpeg())).toBe('damaged')
    expect(await reasonOf('image/png', HTML)).toBe('damaged')
    expect(await reasonOf('image/png', HTML_AS_PNG)).toBe('damaged')
    expect(await reasonOf('image/png', ZEROS)).toBe('damaged')
    expect(await reasonOf('application/pdf', ZEROS)).toBe('damaged')
  })

  test('a worker that never answers ends in a timeout and is gone', async () => {
    const renderer = await start({ worker: PUPPET, timeoutMs: 2_000 })
    const pending = renderer.render(receipt('image/png'), HANG)
    await expect.poll(puppetsAlive).toBe(1)
    expect(await pending).toEqual({ ok: false, reason: 'timeout' })
    expect(puppetsAlive()).toBe(0)
  })

  test('after a crash the next file is rendered', async () => {
    const renderer = await start({ worker: PUPPET })
    const good = await answer(pages(await plainPng(10, 10)))
    const crashed = renderer.render(LOGO, CRASH)
    const next = renderer.render(LOGO, good)
    expect(await crashed).toEqual({ ok: false, reason: 'crashed' })
    expect(await next).toMatchObject({ ok: true, pages: [{ width: 10, height: 10 }] })
  })

  test('a look is rendered while a receipt hangs, and a second receipt waits for its turn', async () => {
    const renderer = await start({ worker: PUPPET })
    const finished: string[] = []
    const hanging = renderer.render(receipt('image/png'), HANG).finally(() => finished.push('hanging'))
    const waiting = renderer.render(receipt('image/png'), HANG).finally(() => finished.push('waiting'))
    expect(await renderer.render(LOGO, await answer(pages(await plainPng(10, 10))))).toMatchObject({ ok: true })
    expect(finished).toEqual([])
    expect(puppetsAlive()).toBe(1)

    await renderer.stop()
    // Nothing is known of these files.
    expect(await Promise.all([hanging, waiting])).toEqual(Array(2).fill({ ok: false, reason: 'away' }))
    await expect.poll(puppetsAlive).toBe(0)
    expect(await renderer.render(LOGO, HANG)).toEqual({ ok: false, reason: 'away' })
  })
})

test('a page 10,000 inches wide is drawn no larger than any other', async () => {
  const wide = pdf([{ width: 720_000, height: 720, colour: [1, 0, 0] }])
  const rendered = await (await childRenderer()).render(receipt('application/pdf'), wide)
  expect(rendered).toMatchObject({ ok: true, pageCount: 1, pages: [{ width: 2000, height: 2 }] })
})

describe('a page that is very tall', () => {
  // No part ends where a line does.
  const LINE = 70

  /** A page of so many lines, each of a colour that tells its number, as a phone or a browser keeps a whole page. */
  async function longCapture(width: number, lines: number): Promise<Buffer> {
    const pixels = Buffer.alloc(width * lines * LINE * 3)
    for (let line = 0; line < lines; line += 1) {
      const colour = Buffer.from([(line % 12) * 20, Math.floor(line / 12) * 20, 128])
      pixels.fill(colour, line * width * LINE * 3, (line + 1) * width * LINE * 3)
    }
    return await sharp(pixels, { raw: { width, height: lines * LINE, channels: 3 } })
      .png({ compressionLevel: 1 })
      .toBuffer()
  }

  /** The lines that stand whole in a part, in order. `height` is that of a line in it. */
  async function wholeLines(part: Buffer, height: number): Promise<number[]> {
    const { data, info } = await sharp(part)
      .extract({ left: 10, top: 0, width: 1, height: (await sharp(part).metadata()).height })
      .raw()
      .toBuffer({ resolveWithObject: true })
    const runs: { line: number; rows: number }[] = []
    for (let row = 0; row < info.height; row += 1) {
      const [red = 0, green = 0] = data.subarray(row * info.channels)
      const line = Math.round(red / 20) + Math.round(green / 20) * 12
      const last = runs.at(-1)
      if (last?.line === line) last.rows += 1
      else runs.push({ line, rows: 1 })
    }
    // Where two lines meet, their colours mix in a few rows.
    return runs.filter(({ rows }) => rows >= height * 0.94).map(({ line }) => line)
  }

  test('a long capture of a screen comes out in parts that can be read, and each line is whole in one', async () => {
    const rendered = await (await childRenderer()).render(receipt('image/png'), await longCapture(1170, 130))
    if (!rendered.ok) throw new Error(rendered.reason)
    // In one piece it would be 260 pixels wide.
    expect(rendered.pages.map(({ width }) => width)).toEqual(Array(5).fill(1170))
    expect(rendered.pageCount).toBe(5)
    const lines = await Promise.all(rendered.pages.map(({ bytes }) => wholeLines(bytes, LINE)))
    expect(lines[0]?.[0]).toBe(0)
    for (const part of lines) expect(part).toEqual([...part].sort((a, b) => a - b))
    expect([...new Set(lines.flat())]).toEqual(Array.from({ length: 130 }, (_, line) => line))
  })

  test('the longest pages get smaller, and never more than five parts', async () => {
    const rendered = await (await childRenderer()).render(receipt('image/png'), await longCapture(400, 140))
    if (!rendered.ok) throw new Error(rendered.reason)
    expect([rendered.pageCount, rendered.pages.length]).toEqual([5, 5])
    expect(rendered.pages[0]).toMatchObject({ width: 389, height: 2000 })
  })

  test.each([
    ['the screen of a phone', 1170, 2532, 924],
    ['a narrow photo', 900, 2300, 783],
    ['a small picture', 300, 1900, 300],
    ['a photo of a long receipt', 1400, 3400, 824],
  ])('%s stays in one piece', async (_name, width, height, drawn) => {
    const rendered = await (await childRenderer()).render(receipt('image/png'), await plainPng(width, height))
    expect(rendered).toMatchObject({ ok: true, pageCount: 1, pages: [{ width: drawn }] })
  })

  test('the page of a computer comes out in parts of 1,400 pixels', async () => {
    const rendered = await (await childRenderer()).render(receipt('image/png'), await plainPng(2880, 12_000))
    expect(rendered).toMatchObject({ ok: true, pageCount: 4, pages: Array(4).fill({ width: 1400 }) })
  })

  test.each([
    ['transparent', { channels: 4 as const, background: '#00000000' }, 255],
    ['half transparent', { channels: 4 as const, background: '#00000080' }, 127],
    ['grey', { channels: 3 as const, background: '#404040' }, 64],
  ])('a tall %s picture has the colours of the whole one', async (name, kind, shade) => {
    const picture = sharp({ create: { width: 1000, height: 5000, ...kind } })
    const file = await (name === 'grey' ? picture.toColourspace('b-w') : picture).png().toBuffer()
    const rendered = await (await childRenderer()).render(receipt('image/png'), file)
    if (!rendered.ok) throw new Error(rendered.reason)
    expect(rendered.pages).toHaveLength(3)
    for (const { bytes } of rendered.pages) expect(await colourAt(bytes, 500, 900)).toEqual(near([shade, shade, shade]))
  })

  test('a photo that lies on its side is measured upright', async () => {
    const lying = await sharp(await plainPng(6000, 1000))
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const rendered = await (await childRenderer()).render(receipt('image/jpeg'), lying)
    expect(rendered).toMatchObject({ ok: true, pageCount: 4, pages: Array(4).fill({ width: 1000 }) })
  })

  test('the long page of a PDF is cut in its place among the others, and a till receipt is not', async () => {
    const file = pdf([
      { width: 595, height: 842, colour: [1, 0, 0] },
      { width: 390, height: 3400, colour: [0, 1, 0], lower: [1, 1, 0] },
      { width: 226, height: 850, colour: [0, 0, 1] },
    ])
    const rendered = await (await childRenderer()).render(receipt('application/pdf'), file)
    if (!rendered.ok) throw new Error(rendered.reason)
    // Five images are read, so the tall page has three of them.
    expect(rendered.pageCount).toBe(5)
    expect(rendered.pages.map(({ width }) => width)).toEqual([1413, 661, 661, 661, 532])
    const colours = await Promise.all(rendered.pages.map(({ bytes }) => colourAt(bytes, 200, 200)))
    expect(colours).toEqual(
      [
        [255, 0, 0],
        [0, 255, 0],
        [0, 255, 0],
        [255, 255, 0],
        [0, 0, 255],
      ].map(near),
    )
  })

  test.each([
    ['one tall page before the last', [3400, 842], [5, 5]],
    ['two tall pages', [3400, 3400], [5, 5]],
    ['five pages, all tall', Array(5).fill(3400), [5, 5]],
    ['more pages than are read', Array(23).fill(3400), [23, 20]],
  ])('every page that was read whole still is: %s', async (_name, heights, [counted, drawn]) => {
    const last = heights.length - 1
    const file = pdf(
      heights.map((height, index) => ({ width: 390, height, colour: index === last ? [0, 0, 1] : [0, 1, 0] })),
    )
    const rendered = await (await childRenderer()).render(receipt('application/pdf'), file)
    if (!rendered.ok) throw new Error(rendered.reason)
    expect([rendered.pageCount, rendered.pages.length]).toEqual([counted, drawn])
    // The last page is among the five images that are read, when the file has no more pages than that.
    const read = await Promise.all(rendered.pages.slice(0, 5).map(({ bytes }) => colourAt(bytes, 100, 100)))
    if (heights.length <= 5) expect(read.at(-1)).toEqual(near([0, 0, 255]))
  })

  test('a page 10,000 inches tall is no larger than any other', async () => {
    const renderer = await childRenderer()
    const endless = await renderer.render(
      receipt('application/pdf'),
      pdf([{ width: 720, height: 720_000, colour: [1, 0, 0] }]),
    )
    expect(endless).toMatchObject({ ok: true, pageCount: 5, pages: Array(5).fill({ width: 10, height: 2000 }) })
  })

  test('a tall logo is never cut', async () => {
    const rendered = await (await childRenderer()).render(LOGO, await plainPng(100, 5000))
    expect(rendered).toMatchObject({ ok: true, pageCount: 1, pages: [{ width: 1, height: 50 }] })
  })
})

test('what was typed in the fields of a PDF form is drawn', async () => {
  const form = pdf([{ width: 100, height: 100, colour: [1, 0, 0], field: [0, 0, 1] }])
  const rendered = await (await childRenderer()).render(receipt('application/pdf'), form)
  if (!rendered.ok || rendered.pages[0] === undefined) throw new Error('Not drawn')
  expect(await colourAt(rendered.pages[0].bytes, 1000, 1000)).toEqual(near([0, 0, 255]))
})

test('only the first 20 pages of a long PDF are drawn, and all are counted', async () => {
  const long = pdf(Array.from({ length: 23 }, () => ({ width: 100, height: 100 })))
  const rendered = await (await childRenderer()).render(receipt('application/pdf'), long)
  if (!rendered.ok) throw new Error(rendered.reason)
  expect([rendered.pageCount, rendered.pages.length]).toEqual([23, 20])
})

test('a page that is too heavy to be kept has too many pixels, and did not crash anything', async () => {
  const [width, height] = [2000, 1200]
  const noise = await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer()
  const renderer = await childRenderer()
  const large = { kind: 'image', mediaType: 'image/png', maxWidth: width, maxHeight: height } as const
  expect(await renderer.render(large, noise)).toEqual({ ok: false, reason: 'too-many-pixels' })
  expect(await renderer.render({ ...large, maxWidth: 200 }, noise)).toMatchObject({ ok: true })
})

test('a file is answered for when no process can be started for it', () => {
  const script = join(folder, 'no-descriptors.mjs')
  const render = pathToFileURL(join(import.meta.dirname, '../src/preview/render.ts')).href
  writeFileSync(
    script,
    `import { closeSync, openSync } from 'node:fs'
import { createRenderer } from ${JSON.stringify(render)}
const renderer = createRenderer({ socket: null })
const file = () => renderer.render(${JSON.stringify(LOGO)}, Buffer.from('file'))
const taken = []
const takeAll = () => { try { for (;;) taken.push(openSync('/dev/null')) } catch {} }
takeAll()
const answers = [await file()]
// Enough to find the program of the child, and too few to talk to it.
closeSync(taken.pop())
answers.push(await file())
for (const each of taken) closeSync(each)
answers.push(await file())
await renderer.stop()
console.log(JSON.stringify(answers))
`,
  )
  const command = 'ulimit -n 64 && exec "$0" --conditions=development "$1"'
  const { stdout, stderr } = spawnSync('/bin/sh', ['-c', command, process.execPath, script], { encoding: 'utf8' })
  expect(stderr).toBe('')
  const away = { ok: false, reason: 'away' }
  expect(JSON.parse(stdout)).toEqual([away, away, { ok: false, reason: 'damaged' }])
})

test('an answer that is not what was asked for is refused', async () => {
  const renderer = await childRenderer({ worker: PUPPET })
  const small = await plainPng(10, 10)
  const webp = await sharp(small).webp().toBuffer()
  const large = await sharp(await plainPng(2001, 10))
    .webp()
    .toBuffer()
  const refused = { ok: false, reason: 'crashed' }

  expect(await renderer.render(receipt('image/png'), await answer(pages(webp)))).toMatchObject({ ok: true })
  for (const hostile of [
    await answer(pages(HTML)),
    await answer(pages(small)),
    await answer(pages(webp, HTML)),
    await answer(pages(large)),
    await answer(pages(webp.subarray(0, 20))),
    await answer(pages(...Array<Buffer>(21).fill(webp))),
    await answer(pages(Buffer.concat([webp, Buffer.alloc(5 * 1024 * 1024)]))),
    await answer({ ok: true, pages: [], pageCount: 0 }),
    await answer({ ok: true, pages: [page(webp)], pageCount: 2 }),
    await answer({ ok: false, reason: 'something else' as 'damaged' }),
    (await answer(pages(webp))).subarray(0, -1),
    Buffer.from('ffffffff', 'hex'),
    Buffer.from('000000046e756c6c', 'hex'),
    HTML,
  ]) {
    expect(await renderer.render(receipt('image/png'), hostile)).toEqual(refused)
  }

  expect(await renderer.render(LOGO, await answer(pages(webp)))).toEqual(refused)
  expect(await renderer.render(LOGO, await answer(pages(await plainPng(101, 10))))).toEqual(refused)
  expect(await renderer.render(LOGO, await answer(pages(small, small)))).toEqual(refused)
})

test('the child has no network, no secret and no file', async () => {
  const probe = join(folder, 'probe.mjs')
  writeFileSync(
    probe,
    `import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
const environment = Object.keys(process.env)
const attempts = {
  fetch: () => fetch('http://127.0.0.1:1234/'),
  read: () => readFile('/etc/passwd'),
  write: () => writeFile(${JSON.stringify(join(folder, 'written'))}, ''),
  spawn: () => spawn('/bin/echo'),
}
const codes = {}
for (const [name, attempt] of Object.entries(attempts)) {
  codes[name] = await Promise.resolve().then(attempt).then(() => 'allowed', (error) => error.code ?? error.cause?.code)
}
console.log(JSON.stringify({ environment, codes }))
`,
  )
  const child = spawnWorker(probe)
  const { environment, codes } = JSON.parse(await text(child.stdout))
  expect(codes).toEqual({
    fetch: 'ERR_ACCESS_DENIED',
    read: 'ERR_ACCESS_DENIED',
    write: 'ERR_ACCESS_DENIED',
    spawn: 'ERR_ACCESS_DENIED',
  })
  // macOS gives this one to every process.
  expect(environment.filter((name: string) => name !== '__CF_USER_TEXT_ENCODING')).toEqual([])
})

test('a service that is away, closes the connection or says nothing in time tells nothing of the file', async () => {
  const socket = join(folder, 'other.sock')
  const away = createRenderer({ socket })
  expect(await away.render(LOGO, HTML)).toEqual({ ok: false, reason: 'away' })

  let greet: 'close' | 'nothing' = 'close'
  const server = createServer((connection) => {
    connection.on('error', () => {})
    if (greet === 'close') connection.destroy()
  })
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  cleanups.push(async () => void server.close())
  expect(await away.render(LOGO, HTML)).toEqual({ ok: false, reason: 'away' })

  greet = 'nothing'
  const impatient = createRenderer({ socket, timeoutMs: 1 })
  expect(await impatient.render(LOGO, HTML)).toEqual({ ok: false, reason: 'away' })
})

test('the service kills the child of a client that went away, and takes the place of one that died', async () => {
  const socket = join(folder, 'left-behind.sock')
  // What a service that was killed leaves in the volume.
  writeFileSync(socket, '')
  const service = await startService({ socket, worker: PUPPET })
  cleanups.push(() => service.stop())
  const client = createRenderer({ socket })
  const pending = client.render(LOGO, HANG)
  await expect.poll(puppetsAlive).toBe(1)
  await client.stop()
  expect(await pending).toEqual({ ok: false, reason: 'away' })
  await expect.poll(puppetsAlive).toBe(0)
})
