/** Sends the verdicts of a review one request at a time, so that two quick changes of one image cannot arrive in the wrong order. What is changed while a request is on its way goes together with the next one. */

import type { ReviewVerdict } from './data-management-client'
import { inRequests, type Verdicts } from './review'

interface VerdictQueueOptions {
  send: (verdict: ReviewVerdict | null, ids: string[]) => Promise<unknown>
  /** These did not arrive, and nothing newer waits for them. Each comes with the verdict that the server still has. */
  onFailed: (stored: Verdicts, error: unknown) => void
  /** Everything was sent. */
  onIdle: () => void
}

export function createVerdictQueue({ send, onFailed, onIdle }: VerdictQueueOptions) {
  let waiting = new Map<string, ReviewVerdict | null>()
  /** What the server has, for the images with a change that it has not confirmed yet. */
  const stored = new Map<string, ReviewVerdict | null>()
  let isSending = false

  async function run() {
    isSending = true
    while (waiting.size > 0) {
      const verdicts = waiting
      waiting = new Map()
      for (const verdict of new Set(verdicts.values())) {
        for (const ids of inRequests([...verdicts].filter(([, of]) => of === verdict).map(([id]) => id))) {
          try {
            await send(verdict, ids)
            for (const id of ids) {
              if (waiting.has(id)) stored.set(id, verdict)
              else stored.delete(id)
            }
          } catch (error) {
            const lost = new Map(ids.filter((id) => !waiting.has(id)).map((id) => [id, stored.get(id) ?? null]))
            for (const id of lost.keys()) stored.delete(id)
            onFailed(lost, error)
          }
        }
      }
    }
    isSending = false
    onIdle()
  }

  return {
    /** `before` is what the images had on the screen until now. */
    add: (verdicts: Verdicts, before: Verdicts) => {
      for (const [id, verdict] of verdicts) {
        if (!stored.has(id)) stored.set(id, before.get(id) ?? null)
        waiting.set(id, verdict)
      }
      if (!isSending && waiting.size > 0) void run()
    },
    isSending: () => isSending,
  }
}
