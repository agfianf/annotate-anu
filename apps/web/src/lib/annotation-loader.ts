export type LoadStatus = 'loading' | 'ready' | 'error'

/** The server refused the request because one of its images is gone, or because it does not know requests for several images. */
const isNotFound = (error: unknown): boolean =>
  (error as { response?: { status?: number } } | null)?.response?.status === 404

interface LoaderOptions {
  concurrency?: number
  /** How many images one request asks for at most. */
  batchSize?: number
}

/**
 * Loads the annotations of images, the one on screen first and by itself, the others many to a request.
 *
 * `load` is for an image somebody waits for. `prepare` names images that would be nice to have, such as neighbours and visible thumbnails; each call replaces the last, so whatever was not started for an image the user already left is dropped.
 */
export class AnnotationLoader {
  private states = new Map<string, LoadStatus>()
  private waiting = new Map<string, Array<{ resolve: () => void; reject: (error: unknown) => void }>>()
  /** Asked for one by one. */
  private urgent: string[] = []
  /** Needed, but nobody looks at them. */
  private needed: string[] = []
  private wanted: string[] = []
  private running = 0
  private listeners = new Set<() => void>()
  private readonly fetch: (imageIds: string[]) => Promise<void>
  private readonly concurrency: number
  private readonly batchSize: number

  constructor(fetch: (imageIds: string[]) => Promise<void>, { concurrency = 4, batchSize = 50 }: LoaderOptions = {}) {
    this.fetch = fetch
    this.concurrency = concurrency
    this.batchSize = batchSize
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  status(imageId: string | null): LoadStatus {
    return (imageId && this.states.get(imageId)) || 'loading'
  }

  /** Resolves once the image is loaded. A failed image is tried again. */
  load(imageId: string): Promise<void> {
    const done = this.wait(imageId)
    this.urgent = this.urgent.filter(id => id !== imageId)
    this.urgent.unshift(imageId)
    this.next()
    return done
  }

  prepare(imageIds: string[]): void {
    this.wanted = imageIds.filter(id => !this.states.has(id))
    this.next()
  }

  async loadAll(imageIds: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    const open = imageIds.filter(id => this.states.get(id) !== 'ready')
    let done = imageIds.length - open.length
    onProgress?.(done, imageIds.length)
    const loaded = open.map(id => this.wait(id).then(() => onProgress?.(++done, imageIds.length)))
    this.needed.push(...open)
    this.next()
    await Promise.all(loaded)
  }

  /** Fetch images again that were loaded already, because they changed on the server. Others are left for when they are needed. */
  async reload(imageIds: readonly string[], first?: string | null): Promise<void> {
    const again = async (ids: readonly string[], load: (ids: string[]) => Promise<unknown>) => {
      const loadedAgain = (ids: readonly string[]) => {
        const loaded = ids.filter(id => this.states.get(id) === 'ready')
        loaded.forEach(id => this.states.delete(id))
        return load(loaded)
      }
      const onTheWay = ids.filter(id => this.states.get(id) === 'loading')
      await Promise.all([
        // At once, so that whoever asks for one of these right after this waits for the new answer
        loadedAgain(ids),
        // What is on its way may be from before the change
        Promise.all(onTheWay.map(id => this.wait(id).catch(() => {}))).then(() => loadedAgain(onTheWay)),
      ])
    }
    await Promise.all([
      again(imageIds.filter(id => id === first), ids => Promise.all(ids.map(id => this.load(id)))),
      again(imageIds.filter(id => id !== first), ids => this.loadAll(ids)),
    ])
  }

  private wait(imageId: string): Promise<void> {
    if (this.states.get(imageId) === 'ready') return Promise.resolve()
    return new Promise((resolve, reject) => {
      const others = this.waiting.get(imageId)
      if (others) others.push({ resolve, reject })
      else this.waiting.set(imageId, [{ resolve, reject }])
    })
  }

  private isOpen = (imageId: string): boolean => !['ready', 'loading'].includes(this.states.get(imageId) ?? '')

  private next(): void {
    this.urgent = this.urgent.filter(this.isOpen)
    // Whoever looks at an image does not wait for the many others that are on their way
    while (this.urgent.length > 0 && this.running <= this.concurrency) void this.run([this.urgent.shift()!])
    while (this.running < this.concurrency) {
      const ids = this.take('needed') ?? this.take('wanted')
      if (!ids) return
      void this.run(ids)
    }
  }

  private take(from: 'needed' | 'wanted'): string[] | null {
    const open = [...new Set(this[from])].filter(this.isOpen)
    this[from] = open.slice(this.batchSize)
    return open.length > 0 ? open.slice(0, this.batchSize) : null
  }

  private async run(imageIds: string[]): Promise<void> {
    this.running++
    this.set(imageIds, 'loading')
    let failure: { error: unknown } | null = null
    try {
      await this.fetch(imageIds)
    } catch (error) {
      failure = { error }
    }
    this.running--
    if (failure && imageIds.length > 1 && isNotFound(failure.error)) {
      // One of them spoils it for all, so each is asked for by itself
      imageIds.forEach(id => this.states.delete(id))
      this.urgent.push(...imageIds)
      this.next()
      return
    }
    this.set(imageIds, failure ? 'error' : 'ready')
    for (const imageId of imageIds) {
      const waiting = this.waiting.get(imageId) ?? []
      this.waiting.delete(imageId)
      for (const { resolve, reject } of waiting) {
        if (failure) reject(failure.error)
        else resolve()
      }
    }
    this.next()
  }

  private set(imageIds: string[], state: LoadStatus): void {
    for (const imageId of imageIds) this.states.set(imageId, state)
    this.listeners.forEach(listener => listener())
  }
}
