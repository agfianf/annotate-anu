export type ImageStatus = 'loading' | 'ready' | 'error'

interface Entry<T> {
  status: ImageStatus
  value?: T
  controller?: AbortController
}

interface ImageCacheOptions<T> {
  load: (imageId: string, signal: AbortSignal) => Promise<T>
  /** Pixels of a decoded image, 4 bytes each. */
  pixels: (value: T) => number
  release: (value: T) => void
  maxPixels: number
}

/**
 * Decoded images around the one on screen. Only what was asked for last is loaded, the first of it before the rest; loads for images the user has left are cancelled, and the images used longest ago go first when memory runs out.
 */
export class ImageCache<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private wanted: readonly string[] = []
  private readonly listeners = new Set<() => void>()
  private readonly options: ImageCacheOptions<T>

  constructor(options: ImageCacheOptions<T>) { this.options = options }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  get(imageId: string | null): T | undefined { return imageId === null ? undefined : this.entries.get(imageId)?.value }

  status(imageId: string | null): ImageStatus { return (imageId !== null && this.entries.get(imageId)?.status) || 'loading' }

  /** Load these images, the first one before the others, and stop loading any other. */
  want(imageIds: readonly string[]) {
    this.wanted = imageIds
    for (const [id, entry] of [...this.entries]) {
      if (imageIds.includes(id)) continue
      if (entry.controller) {
        entry.controller.abort()
        this.entries.delete(id)
      } else if (entry.status === 'error') {
        this.entries.delete(id)
      }
    }
    // Last used goes to the end.
    for (const id of [...imageIds].reverse()) {
      const entry = this.entries.get(id)
      if (!entry) continue
      this.entries.delete(id)
      this.entries.set(id, entry)
    }
    this.evict()
    this.next()
  }

  retry(imageId: string) {
    if (this.entries.get(imageId)?.status === 'error') this.entries.delete(imageId)
    this.next()
    this.notify()
  }

  clear() {
    this.wanted = []
    for (const entry of this.entries.values()) {
      entry.controller?.abort()
      if (entry.value !== undefined) this.options.release(entry.value)
    }
    this.entries.clear()
  }

  private next() {
    const [first, ...others] = this.wanted
    if (first === undefined) return
    this.start(first)
    // The neighbours share the connection only after the image on screen has arrived.
    if (this.entries.get(first)?.controller) return
    for (const id of others) this.start(id)
  }

  private start(imageId: string) {
    if (this.entries.has(imageId)) return
    const controller = new AbortController()
    const entry: Entry<T> = { status: 'loading', controller }
    this.entries.set(imageId, entry)
    this.options.load(imageId, controller.signal).then(
      value => {
        if (this.entries.get(imageId) !== entry) {
          this.options.release(value)
          return
        }
        this.settle(entry, 'ready', value)
      },
      (error: unknown) => {
        if (this.entries.get(imageId) !== entry) return
        console.error('Failed to load image:', error)
        this.settle(entry, 'error')
      },
    )
  }

  private settle(entry: Entry<T>, status: ImageStatus, value?: T) {
    entry.status = status
    entry.value = value
    entry.controller = undefined
    this.evict()
    this.notify()
    this.next()
  }

  private evict() {
    let pixels = 0
    for (const { value } of this.entries.values()) if (value !== undefined) pixels += this.options.pixels(value)
    for (const [id, entry] of [...this.entries]) {
      if (pixels <= this.options.maxPixels) return
      if (entry.value === undefined || this.wanted.includes(id)) continue
      pixels -= this.options.pixels(entry.value)
      this.options.release(entry.value)
      this.entries.delete(id)
    }
  }

  private notify() { for (const listener of [...this.listeners]) listener() }
}
