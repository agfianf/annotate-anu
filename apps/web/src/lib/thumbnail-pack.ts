/** Asks for the thumbnails of a screen together. One by one, each of them costs a round trip and a browser sends only six at a time, so far away from the server a gallery fills in slow waves. */

import { getAccessToken } from './api-client'
import { fetchImageAsBlob, type FetchPriority } from './image-fetch'

const ONE = '/api/v1/share/thumbnail/'
const MANY = '/api/v1/share/thumbnails'
/** Few enough for the address to stay short, and for the first picture not to wait behind too many others. */
const MOST = 24
const MOST_PACKS = 4
/** What may come on screen later leaves room for what is on it. */
const MOST_PACKS_AHEAD = 2

interface Wish {
  url: string
  path: string
  /** Pictures of one address and size can come together. */
  kind: string
  isAhead: boolean
  signal: AbortSignal
  give: (picture: Blob | Promise<Blob>) => void
  /** Set once the picture is there or nobody wants it any more. */
  isOver: boolean
  pack?: Pack
}

interface Pack {
  wishes: Wish[]
  controller: AbortController
}

/** Splits the answer into pictures as it arrives: the place and the size as two 32-bit numbers, then the bytes. */
export function unpacker(onPicture: (place: number, bytes: Uint8Array<ArrayBuffer>) => void) {
  const head = new Uint8Array(8)
  let headFilled = 0
  let picture: Uint8Array<ArrayBuffer> | null = null
  let filled = 0
  return (chunk: Uint8Array) => {
    let at = 0
    while (at < chunk.length || (picture && filled === picture.length)) {
      if (!picture) {
        const part = chunk.subarray(at, at + 8 - headFilled)
        head.set(part, headFilled)
        headFilled += part.length
        at += part.length
        if (headFilled < 8) return
        picture = new Uint8Array(new DataView(head.buffer).getUint32(4))
        filled = 0
      }
      const part = chunk.subarray(at, at + picture.length - filled)
      picture.set(part, filled)
      filled += part.length
      at += part.length
      if (filled < picture.length) return
      onPicture(new DataView(head.buffer).getUint32(0), picture)
      picture = null
      headFilled = 0
    }
  }
}

const waiting: Wish[] = []
const underway = new Set<Pack>()
let isPlanned = false

/** One after the other, in the order in which they were asked for, and what is on screen first. */
function send() {
  isPlanned = false
  while (waiting.length > 0) {
    const first = waiting.find(({ isAhead }) => !isAhead) ?? waiting[0]
    if (underway.size >= (first.isAhead ? MOST_PACKS_AHEAD : MOST_PACKS)) return
    const wishes = waiting.filter(({ kind, isAhead }) => kind === first.kind && isAhead === first.isAhead).slice(0, MOST)
    for (const wish of wishes) waiting.splice(waiting.indexOf(wish), 1)
    void fetchPack(wishes)
  }
}

/** Waits for the rest of the tiles that are drawn in this moment. */
function plan() {
  if (isPlanned) return
  isPlanned = true
  setTimeout(send)
}

const alone = (wish: Wish) => {
  if (wish.isOver) return
  wish.isOver = true
  wish.give(fetchImageAsBlob(wish.url, wish.signal, wish.isAhead ? 'low' : undefined))
}

async function fetchPack(wishes: Wish[]) {
  if (wishes.length === 1) return alone(wishes[0])
  const pack: Pack = { wishes, controller: new AbortController() }
  underway.add(pack)
  for (const wish of wishes) wish.pack = pack
  try {
    const url = new URL(wishes[0].url)
    url.pathname = MANY
    for (const { path } of wishes) url.searchParams.append('path', path)
    const token = getAccessToken()
    const init: RequestInit & { priority: FetchPriority } = { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: pack.controller.signal, priority: wishes[0].isAhead ? 'low' : 'auto' }
    const response = await fetch(url, init)
    if (response.ok && response.body) {
      const unpack = unpacker((place, bytes) => {
        const wish = wishes[place]
        if (!wish || wish.isOver || bytes.length === 0) return
        wish.isOver = true
        wish.give(new Blob([bytes], { type: 'image/jpeg' }))
      })
      const reader = response.body.getReader()
      for (let part = await reader.read(); !part.done; part = await reader.read()) unpack(part.value)
    }
  } catch {
    // Asked for one by one below, which also says what is wrong
  } finally {
    underway.delete(pack)
    plan()
  }
  wishes.forEach(alone)
}

/** A picture by its address. Thumbnails come together with the others that are asked for in the same moment. */
export function fetchPicture(address: string, signal: AbortSignal, priority?: FetchPriority): Promise<Blob> {
  const url = new URL(address, globalThis.location?.origin)
  const isThumbnail = url.pathname.startsWith(ONE) && [...url.searchParams.keys()].join() === 'size'
  if (!isThumbnail) return fetchImageAsBlob(address, signal, priority)
  return new Promise((resolve, reject) => {
    const wish: Wish = {
      url: url.href,
      path: decodeURIComponent(url.pathname.slice(ONE.length)),
      kind: `${url.origin} ${url.searchParams.get('size')}`,
      isAhead: priority === 'low',
      signal,
      give: resolve,
      isOver: false,
    }
    waiting.push(wish)
    signal.addEventListener('abort', () => {
      reject(new DOMException('Nobody waits for this picture any more', 'AbortError'))
      if (wish.isOver) return
      wish.isOver = true
      if (!wish.pack) waiting.splice(waiting.indexOf(wish), 1)
      else if (wish.pack.wishes.every(({ isOver }) => isOver)) wish.pack.controller.abort()
    }, { once: true })
    plan()
  })
}
