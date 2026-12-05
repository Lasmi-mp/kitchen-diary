import {
  ImageError,
  MAX_BYTES,
  MAX_IMAGES_PER_RECIPE,
  THUMB_MAX_CHARS,
  attemptPlan,
  fitSize,
  makeThumbnail,
  processImage,
  recodeImage,
  type ImageCodec,
} from './image-process'

interface Call {
  width: number
  height: number
  mime: string
  quality: number
}

/** A fake browser: the encoded size is bytesPerPixel × pixels × quality. */
function fakeCodec({
  width = 4000,
  height = 3000,
  bytesPerPixel = 0.5,
  webp = true,
  decodeFails = false,
}: { width?: number; height?: number; bytesPerPixel?: number; webp?: boolean; decodeFails?: boolean } = {}) {
  const calls: Call[] = []
  const closed = { count: 0 }
  const codec: ImageCodec = {
    decode: async () => {
      if (decodeFails) throw new Error('bad data')
      return { width, height, source: {} as CanvasImageSource, close: () => void closed.count++ }
    },
    encode: async (_source, w, h, mime, quality) => {
      calls.push({ width: w, height: h, mime, quality })
      // A browser without a WebP encoder silently returns PNG.
      const type = mime === 'image/webp' && !webp ? 'image/png' : mime
      return new Blob([new Uint8Array(Math.max(1, Math.round(w * h * quality * bytesPerPixel)))], { type })
    },
    toDataUrl: async (blob) => `data:${blob.type};base64,${'A'.repeat(Math.ceil((blob.size * 4) / 3))}`,
  }
  return { codec, calls, closed }
}

const photo = (type = 'image/jpeg', size = 3_000_000) => new Blob([new Uint8Array(size)], { type })

test('limits', () => {
  expect(MAX_IMAGES_PER_RECIPE).toBe(20)
})

test('fitSize keeps proportions and never enlarges', () => {
  expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 })
  expect(fitSize(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 })
  expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 })
  expect(fitSize(10000, 1, 1600)).toEqual({ width: 1600, height: 1 })
})

test('attemptPlan: quality first, then size, down to the floor', () => {
  expect(attemptPlan(4000)).toEqual([
    { side: 1600, quality: 0.8 },
    { side: 1600, quality: 0.65 },
    { side: 1600, quality: 0.5 },
    { side: 1280, quality: 0.5 },
    { side: 1024, quality: 0.5 },
    { side: 800, quality: 0.5 },
  ])
  // A small picture is never shrunk below itself
  expect(attemptPlan(500).map((a) => a.side)).toEqual([500, 500, 500])
})

test('a typical photo: one WebP encode at 1600 px, quality 0.8', async () => {
  const { codec, calls, closed } = fakeCodec({ bytesPerPixel: 0.25 })
  const result = await processImage(photo(), codec)
  expect(calls).toEqual([{ width: 1600, height: 1200, mime: 'image/webp', quality: 0.8 }])
  expect(result).toMatchObject({ mime: 'image/webp', width: 1600, height: 1200 })
  expect(result.blob.size).toBeLessThanOrEqual(MAX_BYTES)
  expect(closed.count).toBe(1)
})

test('a heavy photo is encoded harder until it fits under 900 KB', async () => {
  // 1600×1200 at 0.8 ≈ 1.2 MB; at 0.65 ≈ 1.0 MB; at 0.5 ≈ 768 KB
  const { codec, calls } = fakeCodec({ bytesPerPixel: 0.8 })
  const result = await processImage(photo(), codec)
  expect(calls.map((c) => c.quality)).toEqual([0.8, 0.65, 0.5])
  expect(result.blob.size).toBeLessThanOrEqual(MAX_BYTES)
  expect(result.width).toBe(1600)
})

test('then smaller, and at the floor the smallest attempt is kept', async () => {
  const { codec, calls } = fakeCodec({ bytesPerPixel: 4 })
  const result = await processImage(photo(), codec)
  expect(calls.map((c) => c.width)).toEqual([1600, 1600, 1600, 1280, 1024, 800])
  expect(result.width).toBe(800)
  expect(result.blob.size).toBe(Math.min(...calls.map((c) => Math.round(c.width * c.height * c.quality * 4))))
})

test('no WebP encoder (the browser answers with PNG): JPEG, and WebP is not asked for again', async () => {
  const { codec, calls } = fakeCodec({ bytesPerPixel: 0.8, webp: false })
  const result = await processImage(photo(), codec)
  expect(result.mime).toBe('image/jpeg')
  expect(result.blob.type).toBe('image/jpeg')
  expect(calls.map((c) => c.mime)).toEqual(['image/webp', 'image/jpeg', 'image/jpeg', 'image/jpeg'])
})

test('a browser that returns nothing for WebP also falls back to JPEG', async () => {
  const { codec } = fakeCodec({ bytesPerPixel: 0.1 })
  const encode = codec.encode
  codec.encode = (source, w, h, mime, q) => (mime === 'image/webp' ? Promise.resolve(null) : encode(source, w, h, mime, q))
  expect((await processImage(photo(), codec)).mime).toBe('image/jpeg')
})

test('nothing encodable at all is a typed error', async () => {
  const { codec, closed } = fakeCodec()
  codec.encode = async () => null
  await expect(processImage(photo(), codec)).rejects.toMatchObject({ code: 'encode-failed' })
  expect(closed.count).toBe(1)
})

test.each([
  ['a text file', new Blob(['hello'], { type: 'text/plain' }), 'not-image'],
  ['an empty file', new Blob([], { type: 'image/png' }), 'not-image'],
  ['a 41 MB file', new Blob([new Uint8Array(41 * 1024 * 1024)], { type: 'image/jpeg' }), 'too-large'],
])('%s is refused before decoding', async (_name, file, code) => {
  const { codec, calls } = fakeCodec()
  const decode = vi.spyOn(codec, 'decode')
  const error = await processImage(file, codec).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(ImageError)
  expect((error as ImageError).code).toBe(code)
  expect(decode).not.toHaveBeenCalled()
  expect(calls).toEqual([])
})

test('a file that does not decode (an untyped one too) is not a picture', async () => {
  const { codec } = fakeCodec({ decodeFails: true })
  await expect(processImage(new Blob(['%PDF-1.4']), codec)).rejects.toMatchObject({ name: 'ImageError', code: 'not-image' })
})

test('more than 60 megapixels is refused and the bitmap freed', async () => {
  const { codec, closed, calls } = fakeCodec({ width: 10000, height: 6001 })
  await expect(processImage(photo(), codec)).rejects.toMatchObject({ code: 'too-many-pixels' })
  expect(closed.count).toBe(1)
  expect(calls).toEqual([])
})

test('recodeImage is the same pipeline', async () => {
  const { codec, calls } = fakeCodec({ bytesPerPixel: 0.25 })
  const result = await recodeImage(photo('image/png'), codec)
  expect(result.mime).toBe('image/webp')
  expect(calls).toHaveLength(1)
})

test('thumbnail: ~400 px data URL within the budget', async () => {
  // 400×300 at 0.7 with 0.15 B/px ≈ 12.6 KB → ≈ 16.8 K characters
  const { codec, calls } = fakeCodec({ bytesPerPixel: 0.15 })
  const url = await makeThumbnail(photo(), codec)
  expect(url.startsWith('data:image/webp;base64,')).toBe(true)
  expect(url.length).toBeLessThanOrEqual(THUMB_MAX_CHARS)
  expect(calls).toEqual([{ width: 400, height: 300, mime: 'image/webp', quality: 0.7 }])
})

test('thumbnail: a busy picture is squeezed (quality, then size), JPEG without WebP', async () => {
  const { codec, calls } = fakeCodec({ bytesPerPixel: 0.3, webp: false })
  const url = await makeThumbnail(photo(), codec)
  expect(url.startsWith('data:image/jpeg;')).toBe(true)
  expect(url.length).toBeLessThanOrEqual(THUMB_MAX_CHARS)
  expect(calls.slice(1).map((c) => [c.width, c.quality])).toEqual([
    [400, 0.7],
    [400, 0.55],
    [400, 0.4],
  ])
})
