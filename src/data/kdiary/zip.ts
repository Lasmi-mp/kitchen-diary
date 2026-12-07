import { Inflate, strFromU8 } from 'fflate'
import { KdiaryError } from './format'

// A small, defensive ZIP reader for `.kdiary` files. fflate's unzipSync inflates a whole entry
// in one call and keeps decoding past a lying size header (it only stops writing), so a deflate
// bomb could still burn minutes of CPU. Here the central directory is read by hand, every entry
// must own a separate stretch of the file (no two entries may share data: that is how an
// "overlapping" bomb multiplies one stream into thousands), sizes are checked before anything is
// inflated, and entries are inflated with fflate's streaming Inflate in small chunks, stopping the
// moment the output passes its declared size.

export interface ZipEntry {
  name: string
  /** 0 = stored, 8 = deflate; anything else is refused by the caller. */
  compression: number
  /** Compressed size, bytes. */
  size: number
  /** Uncompressed size as declared, bytes. */
  originalSize: number
  crc: number
  /** Where the entry's data starts (after its local header). */
  dataStart: number
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
/** ZIP64 puts this in a 32-bit field. A file within our limits never needs ZIP64. */
const ZIP64_MARK = 0xffffffff
/** Compressed input per push: deflate expands at most ~1032×, so one step yields ≤ ~17 MB. */
const CHUNK = 16 * 1024

const corrupt = (message: string) => new KdiaryError('corrupt', message)

/**
 * Lists the entries of the central directory. Walks it by its size rather than the entry
 * count (a 16-bit field that writers without ZIP64, fflate included, let wrap around).
 */
export function readDirectory(bytes: Uint8Array, maxEntries: number): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  try {
    // The end record is 22 bytes plus a comment of at most 65535. A comment may itself contain
    // the signature, so a candidate counts only if its comment ends exactly at the end of the file.
    let end = -1
    for (let at = bytes.length - 22; at >= 0 && at >= bytes.length - 22 - 65535; at--) {
      if (u32(at) === EOCD && at + 22 + u16(at + 20) === bytes.length) {
        end = at
        break
      }
    }
    if (end < 0) throw corrupt('no end of central directory')
    const directorySize = u32(end + 12)
    const directoryOffset = u32(end + 16)
    if (directorySize === ZIP64_MARK || directoryOffset === ZIP64_MARK) throw corrupt('ZIP64 is not supported')
    if (directoryOffset + directorySize > end) throw corrupt('central directory out of bounds')

    const entries: (ZipEntry & { localOffset: number })[] = []
    let at = directoryOffset
    const stop = directoryOffset + directorySize
    while (at < stop) {
      if (u32(at) !== CENTRAL) throw corrupt('bad central directory entry')
      if (entries.length >= maxEntries) throw new KdiaryError('too-many-files', 'too many entries')
      const flags = u16(at + 8)
      const nameLength = u16(at + 28)
      const next = at + 46 + nameLength + u16(at + 30) + u16(at + 32)
      if (next > stop) throw corrupt('central directory entry out of bounds')
      // Bit 0: encrypted. We never write it and cannot read it.
      if (flags & 1) throw corrupt('encrypted entry')
      const size = u32(at + 20)
      const originalSize = u32(at + 24)
      const localOffset = u32(at + 42)
      if (size === ZIP64_MARK || originalSize === ZIP64_MARK || localOffset === ZIP64_MARK) throw corrupt('ZIP64 is not supported')
      entries.push({
        // Bit 11: the name is UTF-8; otherwise CP437, read as Latin-1 like fflate does.
        name: strFromU8(bytes.subarray(at + 46, at + 46 + nameLength), !(flags & 0x800)),
        compression: u16(at + 10),
        crc: u32(at + 16),
        size,
        originalSize,
        localOffset,
        dataStart: 0,
      })
      at = next
    }

    // Every entry's local header and data must lie before the directory and touch no other
    // entry. Without this, many directory entries can point at one stream and multiply it.
    const byOffset = [...entries].sort((a, b) => a.localOffset - b.localOffset)
    let free = 0
    let compressed = 0
    for (const entry of byOffset) {
      if (entry.localOffset < free) throw corrupt('overlapping entries')
      if (entry.localOffset + 30 > directoryOffset || u32(entry.localOffset) !== LOCAL) throw corrupt('bad local header')
      entry.dataStart = entry.localOffset + 30 + u16(entry.localOffset + 26) + u16(entry.localOffset + 28)
      const dataEnd = entry.dataStart + entry.size
      if (dataEnd > directoryOffset) throw corrupt('entry data out of bounds')
      free = dataEnd
      compressed += entry.size
    }
    if (compressed > bytes.length) throw corrupt('entries larger than the file')
    return entries.map(({ localOffset: _, ...entry }) => entry)
  } catch (error) {
    if (error instanceof KdiaryError) throw error
    // A DataView read past the end: the directory points outside the file.
    throw corrupt('truncated archive')
  }
}

let crcTable: Uint32Array | null = null

export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

class Stop extends Error {}

/** Inflates `data` chunk by chunk into `out`; throws Stop once `out` is full and `stopWhenFull`. */
function inflateInto(data: Uint8Array, out: Uint8Array, stopWhenFull: boolean): number {
  let filled = 0
  const inflater = new Inflate((chunk) => {
    const room = out.length - filled
    if (chunk.length > room) {
      if (!stopWhenFull) throw new Stop('overflow')
      out.set(chunk.subarray(0, room), filled)
      filled = out.length
      throw new Stop('full')
    }
    out.set(chunk, filled)
    filled += chunk.length
    if (stopWhenFull && filled === out.length) throw new Stop('full')
  })
  try {
    if (data.length === 0) inflater.push(data, true)
    for (let i = 0; i < data.length; i += CHUNK) inflater.push(data.subarray(i, i + CHUNK), i + CHUNK >= data.length)
  } catch (error) {
    if (!(error instanceof Stop) || !stopWhenFull || filled !== out.length) throw error
  }
  return filled
}

/**
 * A raw deflate stream inflated in chunks, never producing more than `max` bytes: null when the
 * stream is broken, cut short or would inflate past `max` (a decompression bomb stops there).
 * Input goes in small pieces: deflate expands at most ~1032:1, so one piece of 512 bytes can
 * never make fflate allocate more than about half a megabyte before the check sees it.
 */
export function inflateBounded(data: Uint8Array, max: number): Uint8Array | null {
  const piece = 512
  const out = new Uint8Array(max)
  let size = 0
  let ended = false
  const inflater = new Inflate((chunk, final) => {
    if (chunk.length > out.length - size) throw new Stop('overflow')
    out.set(chunk, size)
    size += chunk.length
    if (final) ended = true
  })
  try {
    if (data.length === 0) inflater.push(data, true)
    for (let i = 0; i < data.length; i += piece) inflater.push(data.subarray(i, i + piece), i + piece >= data.length)
    return ended ? out.slice(0, size) : null
  } catch {
    return null
  }
}

/**
 * The bytes of one entry, or null when the entry is damaged: a broken deflate stream, a size
 * other than declared, or a CRC mismatch. The caller has already checked `originalSize` against
 * its limits; this never produces more than that.
 */
export function extractEntry(bytes: Uint8Array, entry: ZipEntry): Uint8Array | null {
  try {
    const data = bytes.subarray(entry.dataStart, entry.dataStart + entry.size)
    let out: Uint8Array
    if (entry.compression === 0) {
      if (entry.size !== entry.originalSize) return null
      out = data.slice()
    } else if (entry.compression === 8) {
      out = new Uint8Array(entry.originalSize)
      if (inflateInto(data, out, false) !== entry.originalSize) return null
    } else {
      return null
    }
    return crc32(out) === entry.crc ? out : null
  } catch {
    // Overflow, fflate's "invalid block type" / "unexpected EOF".
    return null
  }
}

/** The first `count` bytes of an entry, inflating no more than needed (no CRC: it is a peek). */
export function peekEntry(bytes: Uint8Array, entry: ZipEntry, count: number): Uint8Array | null {
  try {
    const data = bytes.subarray(entry.dataStart, entry.dataStart + entry.size)
    const want = Math.min(count, entry.originalSize)
    if (entry.compression === 0) return data.slice(0, want)
    if (entry.compression !== 8) return null
    const out = new Uint8Array(want)
    return inflateInto(data, out, true) === want ? out : null
  } catch {
    return null
  }
}
