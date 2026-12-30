/** The files used last, at most so many and so many bytes. */
export class RecentBlobs {
  /** The one used longest ago comes first. */
  private readonly blobs = new Map<string, Blob>()
  private readonly maxCount: number
  private readonly maxBytes: number

  constructor(maxCount: number, maxBytes: number) {
    this.maxCount = maxCount
    this.maxBytes = maxBytes
  }

  get(key: string): Blob | undefined {
    const blob = this.blobs.get(key)
    if (blob) {
      this.blobs.delete(key)
      this.blobs.set(key, blob)
    }
    return blob
  }

  set(key: string, blob: Blob): void {
    this.blobs.delete(key)
    this.blobs.set(key, blob)
    let bytes = [...this.blobs.values()].reduce((sum, { size }) => sum + size, 0)
    for (const [oldest, { size }] of this.blobs) {
      if (this.blobs.size <= this.maxCount && bytes <= this.maxBytes) return
      this.blobs.delete(oldest)
      bytes -= size
    }
  }
}
