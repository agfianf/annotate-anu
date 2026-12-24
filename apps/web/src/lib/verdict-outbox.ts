/**
 * Saves the verdicts of one person while they go on judging. What counts for a picture is what the person wants last: requests for one picture go out one after the other, so a verdict, then its reason, then taking it back can never overtake each other. Different pictures do not wait for each other.
 */

import type { QCStats, Verdict } from './qc-client'

export interface Vote {
  verdict: Verdict
  /** The reason. */
  tag: string | null
}

export interface OutboxApi {
  save: (itemKey: string, imageId: string | undefined, vote: Vote) => Promise<QCStats>
  undo: (itemKey: string) => Promise<QCStats>
}

interface Entry {
  key: string
  imageId: string | undefined
  /** What the person said last. Null when there should be no vote. */
  wanted: Vote | null
  /** What the server has. Undefined when that is not known, such as after a lost connection. */
  saved: Vote | null | undefined
  isSending: boolean
  /** What is on its way. */
  sent?: Vote | null
  /** Nobody waits for the answer any more. */
  isGivenUp?: boolean
  /** Why the last request failed. Nothing is sent until the person changes the vote or asks to try again. */
  error?: unknown
}

export interface UnsavedVote {
  wanted: Vote | null
  saved: Vote | null | undefined
}

const isSame = (a: Vote | null | undefined, b: Vote | null) => a !== undefined && a?.verdict === b?.verdict && (a?.tag ?? null) === (b?.tag ?? null)

/** The server read the request and said no, so nothing changed there. */
const isRefusal = (error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status
  return status !== undefined && status < 500
}

interface OutboxOptions {
  api: OutboxApi
  /** Anything changed: what is on its way, or what failed. */
  onChange: () => void
  /** The counts of the review, only when no newer request has answered before. */
  onStats: (stats: QCStats) => void
  /** `wanted` is null when a vote could not be taken back. */
  onFailed: (error: unknown, wanted: Vote | null) => void
  /** Everything has an answer. `overlapped` when requests ran side by side, so that the last counts can miss one of them. */
  onIdle: (overlapped: boolean) => void
}

/** More at once would only make the server slower. */
const AT_ONCE = 4

export class VerdictOutbox {
  private readonly entries = new Map<string, Entry>()
  private readonly options: OutboxOptions
  private readonly waiting: Entry[] = []
  private settled: { entry: Entry; resolve: (isDone: boolean) => void }[] = []
  private sending = 0
  private lastSent = 0
  private lastAnswered = 0
  private overlapped = false

  constructor(options: OutboxOptions) {
    this.options = options
  }

  /** The person's vote on an item from now on, or null to take it back. `saved` is what the server had before, where that is known. */
  want(itemKey: string, vote: Vote | null, { imageId, saved = null }: { imageId?: string; saved?: Vote | null } = {}) {
    let entry = this.entries.get(itemKey)
    if (!entry) this.entries.set(itemKey, (entry = { key: itemKey, imageId, wanted: vote, saved, isSending: false }))
    entry.wanted = vote
    entry.imageId ??= imageId
    entry.error = undefined
    this.start(entry)
    this.options.onChange()
  }

  /** Takes back a vote that may or may not be on the server, and waits until that is done. When it fails, the vote just stays, and what was not saved before still is not. */
  async withdraw(itemKey: string): Promise<boolean> {
    let entry = this.entries.get(itemKey)
    if (!entry) this.entries.set(itemKey, (entry = { key: itemKey, imageId: undefined, wanted: null, saved: null, isSending: false }))
    const before = entry.wanted
    const wasSaved = entry.error === undefined && isSame(entry.saved, before)
    entry.saved = undefined
    this.want(itemKey, null)
    const isDone = await new Promise<boolean>((resolve) => {
      this.settled.push({ entry, resolve })
      this.checkSettled()
    })
    if (entry.error !== undefined) {
      // On its way when it was taken back, it can have arrived first.
      if (wasSaved || isSame(entry.saved, before)) this.entries.delete(itemKey)
      else entry.wanted = before
      this.options.onChange()
    }
    return isDone
  }

  retry() {
    for (const entry of this.entries.values()) {
      if (entry.error === undefined) continue
      entry.error = undefined
      this.start(entry)
    }
    this.options.onChange()
  }

  /** Gives up what is not saved. What is on its way already may still arrive. */
  discard() {
    this.waiting.length = 0
    for (const [key, entry] of this.entries) {
      if (entry.isSending) {
        entry.wanted = entry.sent ?? null
        entry.isGivenUp = true
      } else if (entry.error !== undefined || !isSame(entry.saved, entry.wanted)) {
        entry.error ??= new Error('Given up')
        this.entries.delete(key)
      }
    }
    this.checkSettled()
    this.options.onChange()
  }

  /** Whether the server may not know yet what the person wants for this item. */
  isUnsaved(itemKey: string): boolean {
    const entry = this.entries.get(itemKey)
    return entry !== undefined && (entry.isSending || entry.error !== undefined || !isSame(entry.saved, entry.wanted))
  }

  /** The items whose last request failed. */
  get failed(): string[] {
    return [...this.entries.values()].filter((entry) => entry.error !== undefined).map((entry) => entry.key)
  }

  /** Why the first of them failed. */
  get firstError(): unknown {
    return [...this.entries.values()].find((entry) => entry.error !== undefined)?.error
  }

  /** How many items still wait for an answer. */
  get pending(): number {
    return [...this.entries.values()].filter((entry) => entry.error === undefined && !entry.isGivenUp && (entry.isSending || !isSame(entry.saved, entry.wanted))).length
  }

  /** Votes the counts of the server do not have yet, without those that failed. */
  get unsaved(): UnsavedVote[] {
    return [...this.entries.values()].filter((entry) => entry.error === undefined && !isSame(entry.saved, entry.wanted))
  }

  private start(entry: Entry) {
    if (entry.isSending || this.waiting.includes(entry) || entry.error !== undefined || isSame(entry.saved, entry.wanted)) return
    this.waiting.push(entry)
    this.next()
  }

  private next() {
    while (this.sending < AT_ONCE && this.waiting.length > 0) void this.send(this.waiting.shift()!)
  }

  private async send(entry: Entry) {
    const vote = entry.wanted
    // The person can have changed it back while it waited.
    if (isSame(entry.saved, vote)) return this.settle()
    const number = ++this.lastSent
    entry.isSending = true
    entry.sent = vote
    if (++this.sending > 1) this.overlapped = true
    try {
      const { save, undo } = this.options.api
      const stats = await (vote ? save(entry.key, entry.imageId, vote) : undo(entry.key))
      entry.saved = vote
      if (number > this.lastAnswered) {
        this.lastAnswered = number
        this.options.onStats(stats)
      }
    } catch (error) {
      if (!isRefusal(error)) entry.saved = undefined
      // Something newer is wanted by now, which gets its own try.
      if (entry.wanted === vote && entry.isGivenUp) {
        entry.error = error ?? new Error('Not saved')
        this.entries.delete(entry.key)
      } else if (entry.wanted === vote) {
        entry.error = error ?? new Error('Not saved')
        this.options.onFailed(error, vote)
      }
    }
    entry.isSending = false
    entry.isGivenUp = false
    this.sending--
    this.start(entry)
    this.next()
    this.settle()
  }

  private settle() {
    this.checkSettled()
    this.options.onChange()
    if (this.sending > 0 || this.waiting.length > 0) return
    const { overlapped } = this
    this.overlapped = false
    this.options.onIdle(overlapped)
  }

  private checkSettled() {
    this.settled = this.settled.filter(({ entry, resolve }) => {
      if (entry.error !== undefined) resolve(false)
      else if (!entry.isSending && isSame(entry.saved, entry.wanted)) resolve(entry.wanted === null)
      else return true
      return false
    })
  }
}
