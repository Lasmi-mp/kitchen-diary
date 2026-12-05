// Photo processing (architecture §7 "Обробка фото"): every picture that enters the diary is
// redrawn on a canvas and encoded anew. Redrawing drops EXIF (geolocation included) and
// anything else a file may carry besides pixels; scaling keeps the database and the user's
// cloud drive small. The browser parts (decode, encode, data URL) sit behind a small codec
// interface so that the size loop can be tested in jsdom with fakes.

export const MAX_IMAGES_PER_RECIPE = 20

/** The longer side of a stored picture. */
export const MAX_SIDE = 1600
/** Below this the size loop stops shrinking the picture (unless the original is smaller). */
export const MIN_SIDE = 800
/** A stored picture above this is encoded again, harder. */
export const MAX_BYTES = 900 * 1024
/** Inputs above these are refused before any work: no camera produces them. */
export const MAX_INPUT_BYTES = 40 * 1024 * 1024
export const MAX_INPUT_PIXELS = 60_000_000

export const THUMB_SIDE = 400
/** The thumbnail is stored as a data URL inside the recipe: its LENGTH is the budget. */
export const THUMB_MAX_CHARS = 25 * 1024

const WEBP = 'image/webp'
const JPEG = 'image/jpeg'

export type ImageErrorCode = 'not-image' | 'too-large' | 'too-many-pixels' | 'decode-failed' | 'encode-failed'

/** Why a picture was refused; the app maps `code` to a `photo.error.*` text. */
export class ImageError extends Error {
  readonly code: ImageErrorCode
  constructor(code: ImageErrorCode, message?: string) {
    super(message ?? `Image refused: ${code}`)
    this.name = 'ImageError'
    this.code = code
  }
}

export interface DecodedImage {
  width: number
  height: number
  source: CanvasImageSource
  /** Frees the bitmap or the object URL behind it. */
  close(): void
}

export interface ImageCodec {
  decode(file: Blob): Promise<DecodedImage>
  /** Draws `source` at width×height and encodes it; null when the browser gave nothing. */
  encode(source: CanvasImageSource, width: number, height: number, mime: string, quality: number): Promise<Blob | null>
  toDataUrl(blob: Blob): Promise<string>
}

export interface ProcessedImage {
  blob: Blob
  mime: string
  width: number
  height: number
}

// ----------------------------------------------------------------------------- browser codec

async function decodeWithImg(file: Blob): Promise<DecodedImage> {
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new ImageError('decode-failed')
  }
  // <img> applies EXIF orientation itself (image-orientation: from-image is the CSS default).
  return { width: img.naturalWidth, height: img.naturalHeight, source: img, close: () => URL.revokeObjectURL(url) }
}

export const browserCodec: ImageCodec = {
  async decode(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        // Phones store portrait photos as landscape pixels plus an EXIF turn: apply it now,
        // because the EXIF is gone after the redraw.
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
        return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() }
      } catch {
        // Older Safari: no options argument, or the format is not supported here; try <img>.
      }
    }
    return decodeWithImg(file)
  },

  encode(source, width, height, mime, quality) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.resolve(null)
    if (mime === JPEG) {
      // JPEG has no transparency: without a background transparent parts turn black.
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, width, height)
    return new Promise((resolve) => canvas.toBlob(resolve, mime, quality))
  },

  toDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error ?? new Error('Could not read the thumbnail'))
      reader.readAsDataURL(blob)
    })
  },
}

// ----------------------------------------------------------------------------- pipeline

/** Fits width×height into a box whose longer side is `side` (never enlarges). */
export function fitSize(width: number, height: number, side: number): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= side) return { width, height }
  const scale = side / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Encodes as WebP; when the browser answers with another type (it cannot encode WebP), as JPEG. */
async function encodeOnce(
  codec: ImageCodec,
  decoded: DecodedImage,
  side: number,
  quality: number,
  preferred: string,
): Promise<ProcessedImage> {
  const size = fitSize(decoded.width, decoded.height, side)
  let mime = preferred
  let blob = await codec.encode(decoded.source, size.width, size.height, mime, quality)
  if (mime === WEBP && (!blob || blob.type !== WEBP)) {
    mime = JPEG
    blob = await codec.encode(decoded.source, size.width, size.height, mime, quality)
  }
  if (!blob || blob.size === 0) throw new ImageError('encode-failed')
  return { blob, mime, ...size }
}

/** The order in which the size loop tries harder: quality first, then the size. */
export function attemptPlan(longest: number): { side: number; quality: number }[] {
  const start = Math.min(MAX_SIDE, longest)
  const floor = Math.min(start, MIN_SIDE)
  const plan = [
    { side: start, quality: 0.8 },
    { side: start, quality: 0.65 },
    { side: start, quality: 0.5 },
  ]
  let side = Math.round(start * 0.8)
  // A step barely above the floor would cost an encode for nothing: go to the floor instead.
  while (side > floor * 1.1) {
    plan.push({ side, quality: 0.5 })
    side = Math.round(side * 0.8)
  }
  if (plan[plan.length - 1].side !== floor) plan.push({ side: floor, quality: 0.5 })
  return plan
}

function checkInput(file: Blob): void {
  if (file.size === 0) throw new ImageError('not-image')
  if (file.size > MAX_INPUT_BYTES) throw new ImageError('too-large')
  // An empty type (some file pickers, some clipboards) gets the benefit of the doubt: decoding decides.
  if (file.type !== '' && !file.type.toLowerCase().startsWith('image/')) throw new ImageError('not-image')
}

async function decodeChecked(file: Blob, codec: ImageCodec): Promise<DecodedImage> {
  checkInput(file)
  let decoded: DecodedImage
  try {
    decoded = await codec.decode(file)
  } catch (error) {
    throw error instanceof ImageError ? error : new ImageError('not-image')
  }
  if (!(decoded.width > 0 && decoded.height > 0)) {
    decoded.close()
    throw new ImageError('not-image')
  }
  if (decoded.width * decoded.height > MAX_INPUT_PIXELS) {
    decoded.close()
    throw new ImageError('too-many-pixels')
  }
  return decoded
}

/**
 * A picture ready for the `images` store: longer side ≤ 1600 px, WebP (JPEG where the
 * browser cannot encode WebP), ≤ 900 KB unless even the floor (800 px at quality 0.5) is
 * bigger, in which case the smallest attempt is kept. Rejects with ImageError.
 */
export async function processImage(file: Blob, codec: ImageCodec = browserCodec): Promise<ProcessedImage> {
  const decoded = await decodeChecked(file, codec)
  try {
    let best: ProcessedImage | null = null
    let mime = WEBP
    for (const { side, quality } of attemptPlan(Math.max(decoded.width, decoded.height))) {
      const result = await encodeOnce(codec, decoded, side, quality, mime)
      // Once WebP turned out unsupported, do not ask for it on every attempt.
      mime = result.mime
      if (!best || result.blob.size < best.blob.size) best = result
      if (result.blob.size <= MAX_BYTES) return result
    }
    return best!
  } finally {
    decoded.close()
  }
}

/** For imports: the same pipeline, so a file from outside keeps nothing but its pixels. */
export function recodeImage(blob: Blob, codec: ImageCodec = browserCodec): Promise<ProcessedImage> {
  return processImage(blob, codec)
}

/** A ~400 px thumbnail of the cover as a data URL of at most THUMB_MAX_CHARS (≈ 15–25 KB). */
export async function makeThumbnail(blob: Blob, codec: ImageCodec = browserCodec): Promise<string> {
  const decoded = await decodeChecked(blob, codec)
  try {
    let smallest: string | null = null
    let mime = WEBP
    const plan = [
      { side: THUMB_SIDE, quality: 0.7 },
      { side: THUMB_SIDE, quality: 0.55 },
      { side: THUMB_SIDE, quality: 0.4 },
      { side: 320, quality: 0.4 },
      { side: 240, quality: 0.4 },
    ]
    for (const { side, quality } of plan) {
      const result = await encodeOnce(codec, decoded, side, quality, mime)
      mime = result.mime
      const url = await codec.toDataUrl(result.blob)
      if (smallest === null || url.length < smallest.length) smallest = url
      if (url.length <= THUMB_MAX_CHARS) return url
    }
    return smallest!
  } finally {
    decoded.close()
  }
}
