import type { Annotation } from '../types/annotations'
import type { AnnotationSaver, ImageSaveState, SaverEvents, SaverOptions, SaveState } from './annotation-saver.ts'
import type { SaveTarget } from './annotation-payload.ts'
import { changedAnnotation, type AnnotationChange } from './annotation-store.ts'

/** What the annotation page needs of whoever stores its edits: the saver of one job, or those of several. */
export interface Saving extends Pick<AnnotationSaver, 'merge' | 'mergeSuggestions' | 'edit' | 'discard' | 'getState' | 'subscribe' | 'listen' | 'setOnline' | 'setOptions' | 'saveInBackground'> {
  /** With an image, only what belongs to the same job as it has to be stored. */
  flush: (imageId?: string) => Promise<void>
}

export interface GroupedImage {
  /** As the page knows it. */
  id: string
  jobId: string
  /** As the page of the job knows it. Its saver is the same one, so an edit has to have the same name in both. */
  savedAs: string
}

interface Member {
  jobId: string
  saver: AnnotationSaver
  /** From the name of an image on the page of its job to the one here. */
  names: Map<string, string>
}

const named = (annotation: Annotation, imageId: string): Annotation => (annotation.imageId === imageId ? annotation : { ...annotation, imageId })
const PHASES = ['idle', 'saving', 'error'] as const

/**
 * The savers of several jobs as one. Every edit goes to the job that its image belongs to, and each job is stored by itself: one that fails keeps its edits and holds up no other.
 */
export class SaverGroup implements Saving {
  private readonly members: Member[] = []
  private readonly places = new Map<string, { member: Member; savedAs: string }>()
  private summed: { parts: SaveState[]; state: SaveState } | null = null

  constructor(images: readonly GroupedImage[], saverOf: (jobId: string) => AnnotationSaver) {
    const byJob = new Map<string, Member>()
    for (const { id, jobId, savedAs } of images) {
      let member = byJob.get(jobId)
      if (!member) {
        member = { jobId, saver: saverOf(jobId), names: new Map() }
        byJob.set(jobId, member)
        this.members.push(member)
      }
      member.names.set(savedAs, id)
      this.places.set(id, { member, savedAs })
    }
  }

  private placeOf(imageId: string) {
    const place = this.places.get(imageId)
    // Loud, because an edit that nobody stores would be lost without a word
    if (!place) throw new Error(`The image ${imageId} belongs to no job of this set`)
    return place
  }

  edit(changes: readonly AnnotationChange[], target: SaveTarget): void {
    if (changes.length === 0) return
    const { member, savedAs } = this.placeOf(changedAnnotation(changes[0]).imageId)
    member.saver.edit(changes.map(({ before, after, index }) => ({ before: before && named(before, savedAs), after: after && named(after, savedAs), index })), target)
  }

  merge(imageId: string, loaded: readonly Annotation[], since?: number): Annotation[] {
    const { member, savedAs } = this.placeOf(imageId)
    return member.saver.merge(savedAs, loaded, since).map(annotation => named(annotation, imageId))
  }

  mergeSuggestions(imageId: string, loaded: readonly Annotation[], since?: number): Annotation[] {
    const { member, savedAs } = this.placeOf(imageId)
    return member.saver.mergeSuggestions(savedAs, loaded, since).map(annotation => named(annotation, imageId))
  }

  /** Save now and wait for every job. Rejects when one of them could not be saved, after the others are. */
  async flush(imageId?: string): Promise<void> {
    const members = imageId === undefined ? this.members : [this.placeOf(imageId).member]
    const results = await Promise.allSettled(members.map(({ saver }) => saver.flush()))
    const failed = results.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
  }

  discard(): void { this.members.forEach(({ saver }) => saver.discard()) }
  setOnline(online: boolean): void { this.members.forEach(({ saver }) => saver.setOnline(online)) }
  setOptions(options: SaverOptions): void { this.members.forEach(({ saver }) => saver.setOptions(options)) }
  async saveInBackground(): Promise<void> { await Promise.all(this.members.map(({ saver }) => saver.saveInBackground())) }

  listen({ onCreated, onFailed }: SaverEvents): void {
    for (const { saver, names, jobId } of this.members) {
      saver.listen({
        onCreated: onCreated && ((savedAs, id, backendId) => {
          // The saver can still have edits of an image that is not in the set
          const imageId = names.get(savedAs)
          if (imageId !== undefined) onCreated(imageId, id, backendId)
        }),
        onFailed: onFailed && (message => onFailed(`Job ${jobId}: ${message}`)),
      })
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    const stops = this.members.map(({ saver }) => saver.subscribe(listener))
    return () => stops.forEach(stop => stop())
  }

  /** The states of all jobs in one. It stays the same object until one of them changes. */
  getState = (): SaveState => {
    const parts = this.members.map(({ saver }) => saver.getState())
    if (!this.summed || parts.some((part, i) => part !== this.summed!.parts[i])) this.summed = { parts, state: this.sum(parts) }
    return this.summed.state
  }

  private sum(parts: readonly SaveState[]): SaveState {
    const images = new Map<string, ImageSaveState>()
    let phase = 0, pending = 0
    let lastSavedAt: number | null = null, error: string | null = null
    parts.forEach((part, i) => {
      const { jobId, names } = this.members[i]
      // What failed is said, also while another job is being saved
      phase = Math.max(phase, PHASES.indexOf(part.phase))
      pending += part.pending
      if (part.lastSavedAt !== null) lastSavedAt = Math.max(lastSavedAt ?? 0, part.lastSavedAt)
      if (part.error !== null) error ??= `Job ${jobId}: ${part.error}`
      for (const [savedAs, state] of part.images) {
        const imageId = names.get(savedAs)
        if (imageId !== undefined) images.set(imageId, state)
      }
    })
    return { phase: PHASES[phase], pending, lastSavedAt, error, images }
  }
}
