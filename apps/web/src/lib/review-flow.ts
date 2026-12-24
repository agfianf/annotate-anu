/**
 * Judging the images of a review, without the screen: which image is next, what was judged, which image a reason is about, and what can be taken back. Everything changes at once when a key is pressed, so that the next key already meets the new state. Saving happens behind it, in `VerdictOutbox`.
 */

import type { ListedVerdict, QCItem, QCStats, Verdict } from './qc-client'
import { VerdictOutbox, type OutboxApi, type Vote } from './verdict-outbox.ts'

export interface ReviewApi extends OutboxApi {
  /** The images to judge next. With `withJudged` also those this person has judged. */
  queue: (limit: number, withJudged: boolean) => Promise<{ items: QCItem[]; remaining: number }>
  /** One image, judged or not. Null when it is not in the review, undefined when the server cannot look for one. */
  find: (itemKey: string) => Promise<QCItem | null | undefined>
  stats: () => Promise<QCStats>
}

export interface ReviewEvents {
  /** A vote could not be saved, or not be taken back when `wanted` is null. */
  onFailed: (error: unknown, wanted: Vote | null) => void
  /** Votes were saved and nothing is on its way any more. */
  onSettled: () => void
  /** So many images whose verdict was taken back are not among the next ones. */
  onMissing: (count: number) => void
  onLinkMissing: () => void
}

export interface JudgedItem {
  item: QCItem
  /** Null when the person judged it, but what they said is not known. */
  vote: Vote | null
  /** Judged before this visit. */
  isEarlier: boolean
}

export interface ReviewState {
  /** What is left to judge and loaded, the next one first. */
  queue: QCItem[]
  /** How many are left to judge, loaded or not. Null until the server said so. */
  remaining: number | null
  /** What was judged, in the order of the film strip, the last one at the end. */
  judged: JudgedItem[]
  /** The image on screen. None while the one to show is still loading, so that no verdict lands on another. */
  current: QCItem | undefined
  /** Set when the image on screen was judged already. */
  revisited: JudgedItem | null
  /** For people who may only look: which of the queue is on screen. */
  position: number
  /** The image that a reason would be about. `ago` is 0 for the last one judged. */
  asking: (JudgedItem & { ago: number }) | null
  canUndo: boolean
  isLoading: boolean
  loadError: unknown
  /** Nothing is left to judge. */
  isDone: boolean
  pending: number
  failed: string[]
  /** The counts of the review with the votes that are still on their way. */
  stats: QCStats | undefined
}

const PAGE = 25
/** The most the API gives at once. Viewers get it because no image ever leaves their list, so there is no next page. */
const MOST_AT_ONCE = 200
/** With this many left, the next ones are loaded. */
const FEW = 12
/** So many images are looked for at once. */
const LANES = 4
/** How many of the last verdicts the film strip shows. A reason is only asked about these. */
export const LAST_JUDGED = 5

/** The counts of the server with votes added that it has not answered yet. */
export function withUnsaved(stats: QCStats | undefined, unsaved: { wanted: Vote | null; saved: Vote | null | undefined }[]): QCStats | undefined {
  if (!stats || unsaved.length === 0) return stats
  const counts = { ...stats.by_verdict }
  let { reviewed } = stats
  const add = (verdict: ListedVerdict, by: number) => {
    counts[verdict] = Math.max(0, (counts[verdict] ?? 0) + by)
    reviewed = Math.max(0, reviewed + by)
  }
  for (const { wanted, saved } of unsaved) {
    if (saved) add(saved.verdict, -1)
    if (wanted) add(wanted.verdict, 1)
  }
  return { ...stats, by_verdict: counts, reviewed }
}

export class ReviewFlow {
  private readonly api: ReviewApi
  private readonly events: ReviewEvents
  private readonly outbox: VerdictOutbox
  private readonly listeners = new Set<() => void>()

  private queue: QCItem[] = []
  private remaining = 0
  private readonly judged = new Map<string, JudgedItem>()
  /** The verdicts of this visit, the last one at the end, each with the vote before it. */
  private history: { key: string; before: Vote | null }[] = []
  /** Images put back to be judged again. An answer can be older than that, so they stay whatever it says. */
  private readonly held = new Set<string>()
  /** Images to show first as soon as they are loaded. */
  private first: string[] = []
  /** Nothing is on screen until those are there. */
  private isBringing = false
  /** The image of a link that is still to be shown. */
  private link: string | null = null
  private openKey: string | null = null
  private position = 0
  private isLookOnly = false
  private isLoading = true
  private hasLoaded = false
  private loadError: unknown = null
  private lastLoad = 0
  private emptyLoads = 0
  private serverStats: QCStats | undefined
  /** How often a verdict brought the counts. */
  private answers = 0
  private state: ReviewState

  constructor(api: ReviewApi, events: ReviewEvents) {
    this.api = api
    this.events = events
    this.outbox = new VerdictOutbox({
      api,
      onChange: () => this.emit(),
      onStats: (stats) => {
        this.answers++
        this.serverStats = stats
      },
      onFailed: (error, wanted) => events.onFailed(error, wanted),
      onIdle: (overlapped) => {
        if (overlapped) void this.refreshStats()
        if (this.hasLoaded && this.queue.length === 0 && this.remaining > 0 && !this.isLoading) void this.load()
        events.onSettled()
      },
    })
    this.state = this.describe()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getState = (): ReviewState => this.state

  /** The counts that came with the review, until a verdict brings newer ones. */
  setStats(stats: QCStats | undefined) {
    if (!stats || this.outbox.pending > 0) return
    this.serverStats = stats
    this.emit()
  }

  setLookOnly(isLookOnly: boolean) {
    this.isLookOnly = isLookOnly
  }

  /** The image to show once the first ones are loaded. */
  setLink(itemKey: string) {
    this.link = itemKey
  }

  /** Resolves to false when the images could not be loaded. */
  async load(): Promise<boolean> {
    const thisLoad = ++this.lastLoad
    this.isLoading = true
    this.loadError = null
    this.emit()
    const limit = this.isLookOnly ? MOST_AT_ONCE : Math.min(MOST_AT_ONCE, PAGE + this.outbox.pending + this.outbox.failed.length)
    const { first } = this
    // An answer to this request can be without them, although they are to be judged.
    const unknown = new Set(this.queue.filter(({ item_key }) => this.outbox.isUnsaved(item_key)).map(({ item_key }) => item_key))
    let result
    let found: QCItem[] = []
    try {
      result = await this.api.queue(limit, false)
      const inPage = new Set(result.items.map(({ item_key }) => item_key))
      const missing = first.filter((key) => !inPage.has(key))
      if (missing.length > 0 && thisLoad === this.lastLoad) {
        const looked = await this.findAll(missing)
        if (looked) found = looked
        else result = await this.api.queue(MOST_AT_ONCE, false)
      }
    } catch (error) {
      if (thisLoad !== this.lastLoad) return true
      this.loadError = error
      this.isLoading = false
      this.isBringing = false
      this.emit()
      return false
    }
    if (thisLoad !== this.lastLoad) return true
    this.take(result.items, result.remaining, found, unknown)
    this.isLoading = false
    this.isBringing = false
    this.hasLoaded = true
    // All that came was judged while it was loading. A few tries, in case the server keeps saying the same.
    const isShort = this.queue.length === 0 && this.remaining > 0
    this.emptyLoads = isShort ? this.emptyLoads + 1 : 0
    if (isShort && this.emptyLoads < 3) return this.load()
    if (this.link !== null) await this.openLink(this.link)
    else this.emit()
    return true
  }

  /** These images as far as they are in the review, or null when the server cannot look for them. */
  private async findAll(keys: string[]): Promise<QCItem[] | null> {
    const found: QCItem[] = []
    for (let start = 0; start < keys.length; start += LANES) {
      const answers = await Promise.all(keys.slice(start, start + LANES).map((key) => this.api.find(key)))
      if (answers.includes(undefined)) return null
      found.push(...answers.filter((item) => !!item))
    }
    return found
  }

  /** `found` are images that were looked for. The server counts them already, unlike those in `unknown` that are missing in its answer. */
  private take(items: QCItem[], remaining: number, found: QCItem[], unknown: Set<string>) {
    // An answer can be older than the last verdict: do not bring a judged image back.
    const fresh = items.filter((item) => !this.isJudgedHere(item.item_key))
    const looked = found.filter((item) => !this.isJudgedHere(item.item_key))
    for (const { item_key } of [...looked, ...fresh]) this.judged.delete(item_key)
    const stays = this.isLookOnly ? [] : this.queue.filter((item, index) => index === 0 || this.held.has(item.item_key))
    const known = new Set(items.map((item) => item.item_key))
    const isKept = new Set(stays.map((item) => item.item_key))
    const all = [...stays, ...[...looked, ...fresh].filter((item) => !isKept.has(item.item_key))]
    this.remaining = Math.max(all.length, remaining - (items.length - fresh.length) + stays.filter((item) => !known.has(item.item_key) && unknown.has(item.item_key)).length)

    if (this.first.length > 0) {
      const found = this.first.flatMap((key) => all.find((item) => item.item_key === key) ?? [])
      for (const { item_key } of found) this.held.add(item_key)
      const missing = this.first.length - found.length
      this.first = []
      // After a load that failed the person went on, and keeps the image on screen.
      const front = !this.isBringing && this.queue.length > 0 ? [all[0], ...found.filter((item) => item !== all[0])] : found
      this.queue = [...front, ...all.filter((item) => !front.includes(item))]
      if (this.isBringing) this.openKey = null
      if (missing > 0) this.events.onMissing(missing)
    } else {
      this.queue = all
    }
    this.position = Math.min(this.position, Math.max(0, this.queue.length - 1))
  }

  private isJudgedHere(key: string) {
    const judged = this.judged.get(key)
    return judged !== undefined && !judged.isEarlier
  }

  /** Says the verdict about the image on screen and goes on to the next one. */
  judge(verdict: Verdict) {
    const { current } = this.state
    if (!current || this.isLookOnly) return
    const key = current.item_key
    const before = this.judged.get(key)?.vote ?? null
    const vote = before?.verdict === verdict ? before : { verdict, tag: null }
    this.judged.set(key, { item: current, vote, isEarlier: false })
    if (vote !== before) this.history.push({ key, before })
    if (this.queue.some((item) => item.item_key === key)) {
      this.queue = this.queue.filter((item) => item.item_key !== key)
      this.remaining = Math.max(this.queue.length, this.remaining - 1)
    }
    this.held.delete(key)
    this.openKey = null
    this.emptyLoads = 0
    // Tells the screen as well
    this.outbox.want(key, vote, { imageId: current.image_id, saved: before })
    if (!this.isLoading && this.queue.length <= FEW && (this.remaining > this.queue.length || this.queue.length === 0)) void this.load()
  }

  /** Gives the image that `asking` names this reason, or takes the reason away when it has it already. */
  giveReason(tag: string) {
    const { asking } = this.state
    if (!asking?.vote) return
    const vote = { verdict: asking.vote.verdict, tag: asking.vote.tag === tag ? null : tag }
    const key = asking.item.item_key
    this.judged.set(key, { item: asking.item, vote, isEarlier: false })
    this.outbox.want(key, vote, { imageId: asking.item.image_id, saved: asking.vote })
  }

  /** Takes the last verdict of this visit back, with its reason, and shows that image. */
  undo() {
    if (this.isWaiting) return
    const last = this.history.pop()
    const judged = last && this.judged.get(last.key)
    if (!last || !judged) return
    const { key, before } = last
    this.position = 0
    if (before) {
      this.judged.set(key, { ...judged, vote: before })
      this.openKey = key
    } else {
      this.judged.delete(key)
      this.queue = [judged.item, ...this.queue]
      this.remaining++
      this.held.add(key)
      this.openKey = null
    }
    this.outbox.want(key, before, { imageId: judged.item.image_id, saved: judged.vote })
  }

  /** Takes the verdicts on these back on the server, and answers which of them it did. */
  async takeBack(keys: string[]): Promise<string[]> {
    const isDone = await Promise.all(keys.map((key) => this.outbox.withdraw(key)))
    const done = keys.filter((_, index) => isDone[index])
    for (const key of done) this.judged.delete(key)
    this.history = this.history.filter(({ key }) => !done.includes(key))
    this.emit()
    return done
  }

  /** Shows images first whose verdict was taken back. Resolves to false when the images could not be loaded; then the others go on, and these come up with a later load. */
  bringBack(keys: string[]): Promise<boolean> {
    this.isBringing = true
    this.first = [...keys, ...this.first.filter((key) => !keys.includes(key))]
    return this.load()
  }

  /** Shows an image of the film strip: one that was judged, to judge it again, or one of the next ones. */
  show(itemKey: string) {
    if (this.isLookOnly) {
      const position = this.queue.findIndex((item) => item.item_key === itemKey)
      if (position >= 0) this.position = position
    } else if (this.judged.has(itemKey)) {
      this.openKey = itemKey
      void this.complete(itemKey)
    } else {
      const item = this.queue.find((candidate) => candidate.item_key === itemKey)
      if (item) this.queue = [item, ...this.queue.filter((other) => other !== item)]
      this.openKey = null
    }
    this.emit()
  }

  /** Back from a judged image to the next one that is not judged. */
  goOn() {
    this.openKey = null
    this.emit()
  }

  /** For people who may only look. */
  move(by: number) {
    if (!this.queue[this.position + by]) return
    this.position += by
    this.emit()
  }

  /** Shows the image of a link, judged or not. */
  async openLink(itemKey: string) {
    if (!this.queue.some((item) => item.item_key === itemKey) && !this.judged.has(itemKey)) {
      this.link = itemKey
      this.emit()
      const item = await this.look(itemKey)
      if (!item) {
        this.link = null
        this.emit()
        return this.events.onLinkMissing()
      }
      if (this.isLookOnly) this.queue = [item, ...this.queue]
      else this.judged.set(itemKey, { item, vote: null, isEarlier: true })
    }
    this.link = null
    this.show(itemKey)
  }

  /** An image of this review, judged or not. An older server only has it when it is among the first ones. */
  private async look(itemKey: string): Promise<QCItem | null> {
    try {
      const item = await this.api.find(itemKey)
      if (item !== undefined) return item
      const { items } = await this.api.queue(MOST_AT_ONCE, true)
      return items.find((candidate) => candidate.item_key === itemKey) ?? null
    } catch {
      return null
    }
  }

  /** The film strip has the images from before this visit from the results, which leave some objects out. Once one is open, all of it is needed. */
  private async complete(itemKey: string) {
    const judged = this.judged.get(itemKey)
    if (!judged?.isEarlier || (!judged.item.isPartial && judged.item.annotated_by !== undefined)) return
    const item = await this.api.find(itemKey).catch(() => null)
    const now = this.judged.get(itemKey)
    // Without an answer, what is there has to do.
    if (!item || now?.item !== judged.item) return
    this.judged.set(itemKey, { ...now, item })
    this.emit()
  }

  /** The last ones judged before this visit, for the start of the film strip. */
  setEarlier(items: { item: QCItem; vote: Vote | null }[]) {
    const isOpen = (key: string) => this.judged.has(key) || this.queue.some((item) => item.item_key === key)
    const here = [...this.judged]
    this.judged.clear()
    for (const { item, vote } of items) if (!isOpen(item.item_key) && !here.some(([key]) => key === item.item_key)) this.judged.set(item.item_key, { item, vote, isEarlier: true })
    for (const [key, judged] of here) this.judged.set(key, judged)
    this.emit()
  }

  /** Sends what could not be saved once more. */
  retry() {
    this.outbox.retry()
  }

  /** Resolves once nothing is on its way any more, to whether all of it was saved. */
  settle(): Promise<boolean> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.outbox.pending > 0) return
        stop()
        resolve(this.outbox.failed.length === 0)
      }
      const stop = this.subscribe(check)
      check()
    })
  }

  /** How many verdicts the server may not have. */
  get unsaved(): number {
    return this.outbox.pending + this.outbox.failed.length
  }

  /** Why a verdict could not be saved. */
  get saveError(): unknown {
    return this.outbox.firstError
  }

  /** Leaves without what is not saved. */
  discard() {
    this.outbox.discard()
  }

  private async refreshStats() {
    const before = this.answers
    try {
      const stats = await this.api.stats()
      // A verdict that was answered meanwhile knows better.
      if (this.answers === before) this.setStats(stats)
    } catch {
      // The next verdict brings them.
    }
  }

  private get isWaiting() {
    return this.isBringing || this.link !== null
  }

  private asking(): ReviewState['asking'] {
    const needsWork = (judged: JudgedItem | undefined): judged is JudgedItem => !!judged?.vote && judged.vote.verdict !== 'good'
    if (this.openKey !== null) {
      const open = this.judged.get(this.openKey)
      return needsWork(open) ? { ...open, ago: 0 } : null
    }
    for (let ago = 0; ago < Math.min(LAST_JUDGED, this.history.length); ago++) {
      const judged = this.judged.get(this.history[this.history.length - 1 - ago].key)
      if (needsWork(judged)) return { ...judged, ago }
    }
    return null
  }

  private describe(): ReviewState {
    const revisited = (this.openKey !== null && this.judged.get(this.openKey)) || null
    return {
      queue: this.queue,
      remaining: this.hasLoaded ? this.remaining : null,
      judged: [...this.judged.values()],
      current: this.isWaiting ? undefined : (revisited?.item ?? this.queue[this.position]),
      revisited,
      position: this.position,
      asking: this.isLookOnly || this.isWaiting ? null : this.asking(),
      canUndo: this.history.length > 0 && !this.isWaiting,
      isLoading: this.isLoading,
      loadError: this.loadError,
      isDone: this.hasLoaded && !this.isLoading && !this.isWaiting && !this.loadError && this.queue.length === 0,
      pending: this.outbox.pending,
      failed: this.outbox.failed,
      stats: withUnsaved(this.serverStats, this.outbox.unsaved),
    }
  }

  private emit() {
    this.state = this.describe()
    for (const listener of [...this.listeners]) listener()
  }
}
