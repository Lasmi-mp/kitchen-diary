import { expect } from 'vitest'
import { propsToApp } from './drive-storage'
import type { RemoteProps } from './storage'

// Test-only. Not imported by production code.
// A small stand-in for Drive API v3 (only what the adapter uses), so the adapter is exercised
// through real HTTP-shaped requests: listings with pages, the change feed, multipart uploads.

interface FakeFile {
  id: string
  name: string
  appProperties: Record<string, string>
  modifiedTime: string
  bytes: Uint8Array
  mime: string
}

function readBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('')
const fromLatin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))

export function createFakeDrive(pageSize = 1000) {
  const files = new Map<string, FakeFile>()
  const feed: { fileId: string; removed: boolean }[] = []
  const requests: { method: string; url: URL; token: string | null }[] = []
  let nextId = 1
  let clock = 0
  let failure: ((url: URL, method: string) => Response | 'network' | null) | null = null
  let minToken = 0

  const meta = (f: FakeFile) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties } })
  const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
  // Old enough to count as settled; `touch()` makes a file look freshly written.
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString()

  async function parseMultipart(init: RequestInit) {
    const type = (init.headers as Record<string, string>)['Content-Type']
    const boundary = /boundary=(.+)$/.exec(type)![1]
    const raw = latin1(await readBlob(init.body as Blob))
    const parts = raw.split(`--${boundary}`).slice(1, -1).map((p) => p.replace(/^\r\n/, '').replace(/\r\n$/, ''))
    const split = (p: string) => {
      const at = p.indexOf('\r\n\r\n')
      return { head: p.slice(0, at), body: p.slice(at + 4) }
    }
    const first = split(parts[0])
    const second = split(parts[1])
    const metadata = JSON.parse(new TextDecoder().decode(fromLatin1(first.body))) as {
      name?: string; parents?: string[]; appProperties?: Record<string, string | null>
    }
    return { metadata, bytes: fromLatin1(second.body), mime: /Content-Type: (.+)/.exec(second.head)![1] }
  }

  function applyProps(target: Record<string, string>, patch: Record<string, string | null> = {}) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete target[k]
      else target[k] = v
    }
  }

  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization ?? null
    requests.push({ method, url, token: auth })
    const injected = failure?.(url, method) ?? null
    if (injected === 'network') throw new TypeError('Failed to fetch')
    if (injected) return injected
    const path = url.pathname

    if (path === '/drive/v3/changes/startPageToken') return jsonRes({ startPageToken: String(feed.length) })

    if (path === '/drive/v3/changes') {
      const from = Number(url.searchParams.get('pageToken'))
      if (!Number.isInteger(from) || from < minToken || from > feed.length) {
        return jsonRes({ error: { message: 'Invalid page token', errors: [{ reason: 'invalid' }] } }, 400)
      }
      expect(url.searchParams.get('spaces')).toBe('appDataFolder')
      const slice = feed.slice(from, from + pageSize)
      const end = from + slice.length
      return jsonRes({
        changes: slice.map((c) => {
          const f = files.get(c.fileId)
          return c.removed || !f ? { fileId: c.fileId, removed: true } : { fileId: c.fileId, removed: false, file: meta(f) }
        }),
        ...(end < feed.length ? { nextPageToken: String(end) } : { newStartPageToken: String(end) }),
      })
    }

    if (path === '/drive/v3/files' && method === 'GET') {
      expect(url.searchParams.get('spaces')).toBe('appDataFolder')
      const q = url.searchParams.get('q')
      expect(q).toMatch(/trashed = false$/)
      const named = /^name = '(.*)' and trashed = false$/.exec(q ?? '')
      const wanted = named ? named[1] : null
      const all = [...files.values()].filter((f) => wanted === null || f.name === wanted)
      const from = Number(url.searchParams.get('pageToken') ?? 0)
      const slice = all.slice(from, from + pageSize)
      const end = from + slice.length
      return jsonRes({ files: slice.map(meta), ...(end < all.length ? { nextPageToken: String(end) } : {}) })
    }

    if (path === '/upload/drive/v3/files' && method === 'POST') {
      const { metadata, bytes, mime } = await parseMultipart(init)
      expect(metadata.parents).toEqual(['appDataFolder'])
      const f: FakeFile = { id: `f${nextId++}`, name: metadata.name!, appProperties: {}, modifiedTime: stamp(), bytes, mime }
      applyProps(f.appProperties, metadata.appProperties)
      files.set(f.id, f)
      feed.push({ fileId: f.id, removed: false })
      return jsonRes(meta(f))
    }

    const upload = /^\/upload\/drive\/v3\/files\/(.+)$/.exec(path)
    if (upload && method === 'PATCH') {
      const f = files.get(decodeURIComponent(upload[1]))
      if (!f) return jsonRes({ error: { message: 'File not found', errors: [{ reason: 'notFound' }] } }, 404)
      const { metadata, bytes, mime } = await parseMultipart(init)
      expect(metadata.parents).toBeUndefined()
      applyProps(f.appProperties, metadata.appProperties)
      f.bytes = bytes
      f.mime = mime
      f.modifiedTime = stamp()
      feed.push({ fileId: f.id, removed: false })
      return jsonRes(meta(f))
    }

    const one = /^\/drive\/v3\/files\/(.+)$/.exec(path)
    if (one) {
      const id = decodeURIComponent(one[1])
      const f = files.get(id)
      if (!f) return jsonRes({ error: { message: 'File not found', errors: [{ reason: 'notFound' }] } }, 404)
      if (method === 'DELETE') {
        files.delete(id)
        feed.push({ fileId: id, removed: true })
        return new Response(null, { status: 204 })
      }
      if (url.searchParams.get('alt') === 'media') return new Response(f.bytes.slice().buffer as ArrayBuffer, { status: 200 })
      return jsonRes(meta(f))
    }
    return jsonRes({ error: { message: `Unexpected ${method} ${path}` } }, 500)
  }) as typeof fetch

  return {
    fetch: fetchImpl,
    files,
    requests,
    /** A file put there by "another device". */
    put(name: string, props: RemoteProps, body = '{}') {
      const f: FakeFile = {
        id: `f${nextId++}`, name, appProperties: propsToApp(props, false) as Record<string, string>,
        modifiedTime: stamp(), bytes: new TextEncoder().encode(body), mime: 'application/json',
      }
      files.set(f.id, f)
      feed.push({ fileId: f.id, removed: false })
      return f.id
    },
    deleteById(id: string) {
      files.delete(id)
      feed.push({ fileId: id, removed: true })
    },
    failWith(fn: typeof failure) {
      failure = fn
    },
    expireTokens() {
      minToken = feed.length + 1
    },
    touch(id: string) {
      files.get(id)!.modifiedTime = new Date().toISOString()
    },
    byName: (name: string) => [...files.values()].filter((f) => f.name === name),
  }
}

