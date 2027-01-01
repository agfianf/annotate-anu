import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

const memory = new Map<string, string>()
globalThis.localStorage ??= { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value), removeItem: (key: string) => void memory.delete(key) } as unknown as Storage
const { fetchPicture, unpacker } = await import('./thumbnail-pack.ts')

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const framed = (place: number, text: string) => {
  const bytes = new TextEncoder().encode(text)
  const frame = new Uint8Array(8 + bytes.length)
  new DataView(frame.buffer).setUint32(0, place)
  new DataView(frame.buffer).setUint32(4, bytes.length)
  frame.set(bytes, 8)
  return frame
}
const joined = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((part) => [...part]))
const thumbnail = (name: string) => `http://server.test/api/v1/share/thumbnail/${encodeURIComponent(name)}?size=1x`
const never = new AbortController().signal

test('pictures are found wherever the answer is cut', () => {
  const answer = joined(framed(1, 'second'), framed(0, 'first'), framed(2, ''), framed(3, 'x'))
  for (const size of [1, 3, 8, 9, 200]) {
    const found: [number, string][] = []
    const unpack = unpacker((place, bytes) => found.push([place, new TextDecoder().decode(bytes)]))
    for (let at = 0; at < answer.length; at += size) unpack(answer.slice(at, at + size))
    assert.deepEqual(found, [[1, 'second'], [0, 'first'], [2, ''], [3, 'x']])
  }
})

test('thumbnails asked for together come in one request, and a missing one is asked for alone', async () => {
  const asked: URL[] = []
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(input)
    asked.push(url)
    return url.pathname.endsWith('/thumbnails') ? new Response(joined(framed(1, 'b'), framed(0, 'a'), framed(2, ''))) : new Response('alone')
  }) as typeof fetch
  const pictures = await Promise.all(['a 1.jpg', 'x/b#.jpg', 'c.jpg'].map((name) => fetchPicture(thumbnail(name), never)))
  assert.deepEqual(await Promise.all(pictures.map((picture) => picture.text())), ['a', 'b', 'alone'])
  assert.deepEqual(asked[0].searchParams.getAll('path'), ['a 1.jpg', 'x/b#.jpg', 'c.jpg'])
  assert.equal(asked.length, 2)
})

test('without the route, each is asked for alone', async () => {
  globalThis.fetch = (async (input: string | URL) => (String(input).includes('/thumbnails') ? new Response('', { status: 404 }) : new Response('alone'))) as typeof fetch
  const pictures = await Promise.all(['a', 'b'].map((name) => fetchPicture(thumbnail(name), never)))
  assert.deepEqual(await Promise.all(pictures.map((picture) => picture.text())), ['alone', 'alone'])
})

test('a picture that scrolled away before the request is not asked for', async () => {
  const asked: URL[] = []
  globalThis.fetch = (async (input: string | URL) => {
    asked.push(new URL(input))
    return new Response(joined(framed(0, 'b'), framed(1, 'c')))
  }) as typeof fetch
  const gone = new AbortController()
  const lost = fetchPicture(thumbnail('a'), gone.signal)
  const kept = ['b', 'c'].map((name) => fetchPicture(thumbnail(name), never))
  gone.abort()
  await assert.rejects(lost, { name: 'AbortError' })
  await Promise.all(kept)
  assert.deepEqual(asked[0].searchParams.getAll('path'), ['b', 'c'])
})

test('a picture that is asked for alone is stopped when nobody wants it any more', async () => {
  let asked: AbortSignal | undefined
  globalThis.fetch = ((_input: string | URL, init?: RequestInit) => {
    asked = init!.signal!
    return new Promise((_, reject) => asked!.addEventListener('abort', () => reject(asked!.reason)))
  }) as typeof fetch
  const gone = new AbortController()
  const lost = fetchPicture(thumbnail('only'), gone.signal)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(asked?.aborted, false)
  gone.abort()
  await assert.rejects(lost, { name: 'AbortError' })
  assert.equal(asked?.aborted, true)
})

const crop = (name: string, image: string) => `http://server.test/api/v1/projects/1/explore/crops?object=${name}#${image}`

test('objects of one image are asked for together, also when a pack gets larger by it', async () => {
  const asked: string[][] = []
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(input)
    assert.equal(url.pathname + url.hash, '/api/v1/projects/1/explore/crops')
    const names = url.searchParams.getAll('object')
    asked.push(names)
    return new Response(joined(...names.map((name, place) => framed(place, name))))
  }) as typeof fetch
  const names = Array.from({ length: 50 }, (_, place) => `o${place}`)
  const pictures = await Promise.all(names.map((name, place) => fetchPicture(crop(name, place < 20 ? 'a' : 'b'), never)))
  assert.deepEqual(await Promise.all(pictures.map((picture) => picture.text())), names)
  assert.deepEqual(asked.map(({ length }) => length), [50])
})

test('an object without a picture fails and is not asked for again', async () => {
  let count = 0
  globalThis.fetch = (async () => {
    count++
    return new Response(framed(0, ''))
  }) as typeof fetch
  await assert.rejects(fetchPicture(crop('gone', 'a'), never), /could not be shown/)
  assert.equal(count, 1)
})
