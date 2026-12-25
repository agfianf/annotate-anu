export type LoadStatus = 'loading' | 'ready' | 'error'

/**
 * Loads the annotations of images one by one, the one on screen first.
 *
 * `load` is for an image somebody waits for. `prepare` names images that would be nice to have, such as neighbours and visible thumbnails; each call replaces the last, so whatever was not started for an image the user already left is dropped.
 */
export class AnnotationLoader {
  private states = new Map<string, LoadStatus>()
  private waiting = new Map<string, Array<{ resolve: () => void; reject: (error: unknown) => void }>>()
  private urgent: string[] = []
  private wanted: string[] = []
  private running = 0
  private listeners = new Set<() => void>()
  private readonly fetch: (imageId: string) => Promise<void>
  private readonly concurrency: number

  constructor(fetch: (imageId: string) => Promise<void>, concurrency = 4) {
    this.fetch = fetch
    this.concurrency = concurrency
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  status(imageId: string | null): LoadStatus {
    return (imageId && this.states.get(imageId)) || 'loading'
  }

  /** Resolves once the image is loaded. A failed image is tried again. */
  load(imageId: string, first = true): Promise<void> {
    if (this.states.get(imageId) === 'ready') return Promise.resolve()
    const done = new Promise<void>((resolve, reject) => {
      const others = this.waiting.get(imageId)
      if (others) others.push({ resolve, reject })
      else this.waiting.set(imageId, [{ resolve, reject }])
    })
    if (this.states.get(imageId) !== 'loading') {
      this.urgent = this.urgent.filter(id => id !== imageId)
      if (first) this.urgent.unshift(imageId)
      else this.urgent.push(imageId)
      this.next()
    }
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
    await Promise.all(open.map(id => this.load(id, false).then(() => onProgress?.(++done, imageIds.length))))
  }

  /** Fetch images again that were loaded already, because they changed on the server. Others are left for when they are needed. */
  async reload(imageIds: readonly string[], first?: string | null): Promise<void> {
    await Promise.all(imageIds.map(async id => {
      // What is on its way may be from before the change
      if (this.states.get(id) === 'loading') await this.load(id).catch(() => {})
      if (this.states.get(id) !== 'ready') return
      this.states.delete(id)
      await this.load(id, id === first)
    }))
  }

  private next(): void {
    while (this.running < this.concurrency) {
      const imageId = this.urgent.shift() ?? this.wanted.shift()
      if (!imageId) return
      const state = this.states.get(imageId)
      if (state === 'ready' || state === 'loading') continue
      void this.run(imageId)
    }
  }

  private async run(imageId: string): Promise<void> {
    this.running++
    this.set(imageId, 'loading')
    let failure: { error: unknown } | null = null
    try {
      await this.fetch(imageId)
    } catch (error) {
      failure = { error }
    }
    this.running--
    this.set(imageId, failure ? 'error' : 'ready')
    const waiting = this.waiting.get(imageId) ?? []
    this.waiting.delete(imageId)
    for (const { resolve, reject } of waiting) {
      if (failure) reject(failure.error)
      else resolve()
    }
    this.next()
  }

  private set(imageId: string, state: LoadStatus): void {
    this.states.set(imageId, state)
    this.listeners.forEach(listener => listener())
  }
}
