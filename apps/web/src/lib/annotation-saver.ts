import type { Annotation } from '../types/annotations'
import { buildSavePayload, frontendIdOf, type DecisionOperation, type SaveOperation, type SavePayload, type SaveTarget } from './annotation-payload.ts'
import { describeServiceError } from './api-error.ts'
import { changedAnnotation, type AnnotationChange } from './annotation-store.ts'
import { decisionsOf, type Decision } from './suggestions.ts'
import { generateUUID } from './utils.ts'

/** An annotation as the server stores it; only what is needed to recognise one of ours. */
export interface StoredRow {
  id: string
  attributes?: Record<string, unknown> | null
}

export interface SaverApi {
  send: (images: SavePayload, signal: AbortSignal) => Promise<{ synced_images: string[]; created_ids?: Record<string, string> | null }>
  /** Every annotation the server has for one image. */
  rows: (serverImageId: string) => Promise<StoredRow[]>
}

export interface SaverEvents {
  onCreated?: (imageId: string, id: string, backendId: string) => void
  /** Saving started to fail. Called once, not again for every retry. */
  onFailed?: (message: string) => void
}

export interface SaverOptions {
  enabled: boolean
  intervalMs: number
  /** How long the server may still be working on a request whose answer was lost. */
  settleMs?: number
}

export interface ImageSaveState {
  count: number
  hasError: boolean
}

export interface SaveState {
  phase: 'idle' | 'saving' | 'error'
  pending: number
  lastSavedAt: number | null
  error: string | null
  /** Images with unsaved edits. */
  images: ReadonlyMap<string, ImageSaveState>
}

/** Something that the user wants stored in some way. */
interface Tracked {
  imageId: string
  target: SaveTarget
  /** Edits up to this number were made here; up to `savedRevision` they are on the server. */
  revision: number
  savedRevision: number
  /** The server refused exactly this revision; sending it again would be refused again. */
  refusedRevision?: number
  acknowledgedAt?: number
}

/** A suggestion that was rejected, or opened again. */
interface Decided extends Tracked {
  suggestion: Annotation
  decision: Decision
}

interface Entry extends Tracked {
  id: string
  type: Annotation['type']
  /** What the user wants stored; null when they deleted it. */
  desired: Annotation | null
  backendId?: string
  /** The row the server deleted on our request, which an answer from before that still has. */
  removedId?: string
  /** Names the row being created in every attempt to create it, until the server has acknowledged it. */
  createKey?: string
  /** A create was sent and no answer came back, so the server may or may not have the annotation. */
  unanswered?: boolean
  lostAt?: number
}

interface SentLabel extends SaveOperation {
  entry: Entry
  revision: number
}

interface SentDecision extends DecisionOperation {
  entry: Decided
  revision: number
}

type Sent = SentLabel | SentDecision

/** The server answers slightly before its transaction is committed; within this time a missing row proves nothing. */
const COMMIT_LAG_MS = 2000
const MAX_RETRY_MS = 60_000
/** More refusals than this in one round mean the job itself is the problem, not single annotations. */
const MAX_REFUSALS = 20

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | null)?.response?.status

/** The server understood the request and said no, so nothing of it was stored. */
function isRefusal(error: unknown): boolean {
  const status = statusOf(error)
  return status !== undefined && status >= 400 && status < 500 && ![401, 403, 408, 425, 429].includes(status)
}

/** The answer names new rows by front-end ID alone, so a request may carry each of those only once. */
function batches(operations: Sent[]): Sent[][] {
  const result: Sent[][] = []
  const seen = new Map<string, number>()
  for (const operation of operations) {
    let at = 0
    if (operation.kind === 'create') {
      const frontendId = frontendIdOf(operation.annotation!)
      at = seen.get(frontendId) ?? 0
      seen.set(frontendId, at + 1)
    }
    ;(result[at] ??= []).push(operation)
  }
  return result
}

/** The row a create ended in. One that was saved again since from another page has lost its key and is known by its front-end ID only; one with another key is another row. */
function createdRow(rows: readonly StoredRow[], createKey: string | undefined, frontendId: string): StoredRow | undefined {
  return rows.find(({ attributes }) => createKey !== undefined && attributes?.createKey === createKey)
    ?? rows.find(({ attributes }) => attributes?.createKey === undefined && attributes?.frontendId === frontendId)
}

const wait = (ms: number): Promise<void> => ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve()

function lost(entry: Entry): void {
  entry.unanswered = true
  entry.lostAt = Date.now()
}

/**
 * Brings the server to the state the user sees.
 *
 * For every edited annotation it remembers what the user wants and what the server is known to have, and derives create, update or delete from the difference at the moment of sending. Edits made during a request, undone deletes and edits repeated after a failure therefore all end in the right single row. It does not depend on React and keeps working after the page is left.
 */
export class AnnotationSaver {
  private entries = new Map<string, Entry>()
  /** By the ID of the suggestion. */
  private decided = new Map<string, Decided>()
  private listeners = new Set<() => void>()
  private state: SaveState = { phase: 'idle', pending: 0, lastSavedAt: null, error: null, images: new Map() }
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private failures = 0
  private online = true
  private readonly api: SaverApi
  private options: SaverOptions
  private events: SaverEvents = {}
  private readonly closing = new AbortController()

  constructor(api: SaverApi, options: SaverOptions) {
    this.api = api
    this.options = options
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getState = (): SaveState => this.state

  setOptions(options: SaverOptions): void {
    this.options = options
    this.stopTimer()
    this.schedule()
  }

  /** Whom to tell about new rows and failures; one listener at a time. */
  listen(events: SaverEvents): void { this.events = events }

  setOnline(online: boolean): void {
    this.online = online
    if (!online) return
    this.failures = 0
    void this.saveInBackground()
  }

  edit(changes: readonly AnnotationChange[], target: SaveTarget): void {
    for (const change of changes) {
      const annotation = changedAnnotation(change)
      if (annotation.isSuggestion) continue
      const entry = this.entryFor(annotation, target)
      entry.desired = change.after
      entry.revision++
      // Added and removed again before the server heard of it.
      if (!entry.desired && !entry.backendId && !this.mayExist(entry)) this.entries.delete(this.key(entry))
    }
    this.decide(changes, target)
    this.publish()
    this.schedule()
  }

  private decide(changes: readonly AnnotationChange[], target: SaveTarget): void {
    const subjects = new Map(changes.map(change => changedAnnotation(change)).map(a => [a.predictionId, a]))
    // As it was suggested, where the edit has it, to show it again should it open again
    for (const change of changes) if (changedAnnotation(change).isSuggestion) subjects.set(changedAnnotation(change).predictionId, changedAnnotation(change))
    for (const [id, decision] of decisionsOf(changes)) {
      const before = this.decided.get(id)
      if (decision === 'accepted') {
        // The label says so, whatever was decided before
        this.decided.delete(id)
        continue
      }
      const suggestion = subjects.get(id)!
      this.decided.set(id, { savedRevision: 0, ...before, imageId: suggestion.imageId, target, suggestion, decision, revision: (before?.revision ?? 0) + 1 })
    }
  }

  /** Forget every edit that is not on the server yet. */
  discard(): void {
    for (const [key, entry] of this.entries) if (this.isPending(entry)) this.entries.delete(key)
    for (const [key, entry] of this.decided) if (this.isPending(entry)) this.decided.delete(key)
    this.failures = 0
    this.stopTimer()
    this.publish(this.running ? 'saving' : 'idle', null)
  }

  /** Forget everything and never send anything again, not even what is on its way in several requests. */
  close(): void {
    this.closing.abort()
    this.entries.clear()
    this.decided.clear()
    this.stopTimer()
    this.publish('idle', null)
  }

  /**
   * Lay the edits of an image over what the server returned for it: those not stored yet, and those stored so late that the answer may not have them.
   * @param since - when the server was asked
   */
  merge(imageId: string, loaded: readonly Annotation[], since = Date.now()): Annotation[] {
    const result = [...loaded]
    for (const entry of this.entries.values()) {
      if (entry.imageId !== imageId) continue
      const { id, desired, backendId, removedId } = entry
      const sameId = result.findIndex(a => a.id === id)
      const isOlder = (entry.acknowledgedAt ?? 0) <= since - COMMIT_LAG_MS
      if (!this.isPending(entry) && isOlder) {
        // Somebody may have deleted and restored it since, which gave it a new row
        if (sameId >= 0) entry.backendId = result[sameId].backendId
        continue
      }
      const at = result.findIndex(a => !!a.backendId && (a.backendId === backendId || a.backendId === removedId))
      // Without an answer to its create, a row with its ID is most likely that create. The next save finds out.
      const own = at < 0 && !backendId && this.mayExist(entry) ? sameId : at
      if (sameId >= 0 && sameId !== own) {
        // Two rows can share a front-end ID. The other one gets the name it has when both are loaded together.
        const other = result[sameId]
        result[sameId] = { ...other, id: `backend-${other.backendId}`, originalFrontendId: undefined }
      }
      if (own < 0) {
        if (desired) result.push({ ...desired, backendId })
      } else if (desired) result[own] = { ...desired, backendId }
      else result.splice(own, 1)
    }
    return result
  }

  /** The suggestions of an image as the server returned them, without those decided here since, and with those opened again. */
  mergeSuggestions(imageId: string, loaded: readonly Annotation[], since = Date.now()): Annotation[] {
    const isNewer = (entry: Tracked) => entry.imageId === imageId && (this.isPending(entry) || (entry.acknowledgedAt ?? 0) > since)
    const gone = new Set<string | undefined>()
    for (const entry of this.entries.values()) if (entry.desired?.predictionId && isNewer(entry)) gone.add(entry.desired.predictionId)
    const back: Annotation[] = []
    for (const [id, entry] of this.decided) {
      if (!isNewer(entry)) continue
      if (entry.decision === 'rejected') gone.add(id)
      else if (!gone.has(id) && !loaded.some(a => a.id === id)) back.push(entry.suggestion)
    }
    return [...loaded.filter(a => !gone.has(a.id)), ...back]
  }

  /** Save now and wait. Rejects when something could not be saved. */
  async flush(): Promise<void> {
    for (const entry of this.tracked()) entry.refusedRevision = undefined
    while (this.sendable().length > 0) await this.save()
    if (this.state.pending > 0) throw new Error(this.state.error ?? 'Some annotations could not be saved')
  }

  private key({ imageId, id }: { imageId: string; id: string }): string {
    return `${imageId}\n${id}`
  }

  private entryFor(annotation: Annotation, target: SaveTarget): Entry {
    const key = this.key(annotation)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        imageId: annotation.imageId, id: annotation.id, type: annotation.type, target,
        desired: annotation, backendId: annotation.backendId, revision: 0, savedRevision: 0,
      }
      this.entries.set(key, entry)
    }
    return entry
  }

  private tracked(): Tracked[] {
    return [...this.entries.values(), ...this.decided.values()]
  }

  private isPending(entry: Tracked): boolean {
    return entry.revision > entry.savedRevision
  }

  private mayExist(entry: Entry): boolean {
    return !!entry.unanswered || this.inFlight.has(entry)
  }

  private inFlight = new Set<Tracked>()

  private isSendable = (e: Tracked): boolean => this.isPending(e) && e.refusedRevision !== e.revision

  private sendable(): Tracked[] {
    return this.tracked().filter(this.isSendable)
  }

  private publish(phase: SaveState['phase'] = this.state.phase, error: string | null = this.state.error): void {
    const images = new Map<string, ImageSaveState>()
    let pending = 0
    for (const entry of this.tracked()) {
      if (!this.isPending(entry)) continue
      pending++
      const image = images.get(entry.imageId) ?? { count: 0, hasError: false }
      images.set(entry.imageId, {
        count: image.count + 1,
        hasError: image.hasError || phase === 'error' || entry.refusedRevision === entry.revision,
      })
    }
    this.state = { ...this.state, phase, error, pending, images }
    this.listeners.forEach(listener => listener())
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(): void {
    if (!this.options.enabled || this.timer !== null || this.running || this.sendable().length === 0) return
    const delay = Math.min(MAX_RETRY_MS, this.options.intervalMs * 2 ** Math.max(0, this.failures - 1))
    this.timer = setTimeout(() => {
      this.timer = null
      void this.saveInBackground()
    }, Math.max(delay, this.failures ? this.options.intervalMs : 0))
  }

  saveInBackground(): Promise<void> {
    return this.save().catch(() => {})
  }

  private save(): Promise<void> {
    if (this.running) return this.running
    this.stopTimer()
    const run = this.round().finally(() => {
      this.running = null
      this.inFlight.clear()
      this.schedule()
    })
    this.running = run
    return run
  }

  private async round(): Promise<void> {
    if (this.sendable().length === 0) return
    if (!this.online) throw new Error('You are offline. Reconnect before saving.')
    this.publish('saving', null)
    try {
      await this.settleUnanswered()
      const refusals: string[] = []
      for (const batch of batches(this.operations())) await this.send(batch, refusals)
      this.failures = 0
      this.state = { ...this.state, lastSavedAt: Date.now() }
      if (refusals.length > 0) {
        this.publish('error', refusals[0])
        this.events.onFailed?.(refusals[0])
      } else {
        const refused = this.tracked().some(e => this.isPending(e) && e.refusedRevision === e.revision)
        this.publish(refused ? 'error' : 'idle', null)
      }
    } catch (error) {
      if (this.closing.signal.aborted) return
      this.failures++
      this.publish('error', describeServiceError(error))
      if (this.failures === 1) this.events.onFailed?.(describeServiceError(error))
      throw error
    }
  }

  /** Find out what became of creates whose answer was lost, so that they are not stored twice. */
  private async settleUnanswered(): Promise<void> {
    const open = [...this.entries.values()].filter(entry => entry.unanswered)
    if (open.length === 0) return
    await wait(Math.max(...open.map(entry => entry.lostAt ?? 0)) + (this.options.settleMs ?? 1000) - Date.now())
    const images = new Map(open.map(entry => [entry.target.serverImageId, entry.target]))
    for (const serverImageId of images.keys()) {
      const rows = await this.api.rows(serverImageId)
      const known = new Set([...this.entries.values()].map(entry => entry.backendId))
      for (const entry of open.filter(e => e.target.serverImageId === serverImageId)) {
        const frontendId = entry.desired ? frontendIdOf(entry.desired) : entry.id
        const row = createdRow(rows.filter(r => !known.has(r.id)), entry.createKey, frontendId)
        entry.unanswered = false
        if (row) this.created(entry, row.id)
      }
    }
  }

  private operations(): Sent[] {
    const operations: Sent[] = []
    for (const entry of [...this.entries.values()].filter(this.isSendable)) {
      const { desired, backendId, type, target, revision } = entry
      if (!desired && !backendId) {
        this.entries.delete(this.key(entry))
        continue
      }
      const kind = !desired ? 'delete' : backendId ? 'update' : 'create'
      if (kind === 'create') entry.createKey ??= generateUUID()
      operations.push({ kind, type, annotation: desired, backendId, createKey: entry.createKey, target, entry, revision })
    }
    // After the labels: undoing an acceptance deletes the label and opens the suggestion again
    for (const [predictionId, entry] of this.decided) {
      const { target, revision, decision } = entry
      if (this.isSendable(entry)) operations.push({ kind: 'decide', predictionId, decision, target, entry, revision })
    }
    // Keep an image's edits together, so that splitting a refused request separates images first.
    return operations.sort((a, b) => a.target.serverImageId.localeCompare(b.target.serverImageId))
  }

  private async send(operations: Sent[], refusals: string[]): Promise<void> {
    this.closing.signal.throwIfAborted()
    operations.forEach(({ entry }) => this.inFlight.add(entry))
    let answer: Awaited<ReturnType<SaverApi['send']>>
    try {
      answer = await this.api.send(buildSavePayload(operations), this.closing.signal)
    } catch (error) {
      if (!isRefusal(error)) {
        for (const operation of operations) if (operation.kind === 'create') lost(operation.entry)
        throw error
      }
      // One transaction carries everything, so one bad edit fails them all. Split until it stands alone.
      if (refusals.length >= MAX_REFUSALS) throw error
      if (operations.length > 1) {
        const half = operations.length >> 1
        await this.send(operations.slice(0, half), refusals)
        await this.send(operations.slice(half), refusals)
        return
      }
      await this.refused(operations[0], error, refusals)
      return
    }
    this.acknowledge(operations, answer.synced_images, answer.created_ids ?? {})
  }

  private async refused(operation: Sent, error: unknown, refusals: string[]): Promise<void> {
    if (operation.kind === 'update' && statusOf(error) === 404) {
      const { entry } = operation
      const rows = await this.api.rows(entry.target.serverImageId)
      if (!rows.some(row => row.id === entry.backendId)) {
        // Somebody else deleted it while it was edited here. The edit is newer, so store it again; a row this page created a moment ago may merely not be visible yet, so then only try again.
        if (Date.now() - (entry.acknowledgedAt ?? 0) > COMMIT_LAG_MS) entry.backendId = undefined
        else await wait(300)
        return
      }
    }
    operation.entry.refusedRevision = operation.revision
    refusals.push(describeServiceError(error))
  }

  private acknowledge(operations: Sent[], images: string[], createdIds: Record<string, string>): void {
    let missing = 0
    for (const operation of operations) {
      const { target, revision } = operation
      if (operation.kind === 'decide') {
        if (images.includes(target.serverImageId)) {
          operation.entry.acknowledgedAt = Date.now()
          operation.entry.savedRevision = Math.max(operation.entry.savedRevision, revision)
        } else missing++
        continue
      }
      const { kind, entry, annotation } = operation
      const backendId = kind === 'create' ? createdIds[frontendIdOf(annotation!)] : entry.backendId
      if (!images.includes(target.serverImageId) || !backendId) {
        if (kind === 'create') lost(entry)
        missing++
        continue
      }
      entry.acknowledgedAt = Date.now()
      entry.savedRevision = Math.max(entry.savedRevision, revision)
      if (kind === 'create') this.created(entry, backendId)
      else if (kind === 'delete') {
        entry.removedId = backendId
        entry.backendId = undefined
      }
    }
    this.publish()
    if (missing > 0) throw new Error('The server did not acknowledge every annotation. Changes remain pending.')
  }

  private created(entry: Entry, backendId: string): void {
    entry.backendId = backendId
    entry.createKey = undefined
    entry.acknowledgedAt = Date.now()
    this.events.onCreated?.(entry.imageId, entry.id, backendId)
  }
}
