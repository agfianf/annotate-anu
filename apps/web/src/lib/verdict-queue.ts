/** Sends the verdicts of a review one request at a time, so that two quick changes of one image cannot arrive in the wrong order. What is changed while a request is on its way goes together with the next one. */

import type { ReviewVerdict } from './data-management-client'
import { inRequests, type Verdicts } from './review'

interface VerdictQueueOptions {
  send: (verdict: ReviewVerdict | null, ids: string[]) => Promise<unknown>
  /** These did not arrive, and nothing newer waits for them. */
  onFailed: (ids: string[], error: unknown) => void
  /** Everything was sent. */
  onIdle: () => void
}

export function createVerdictQueue({ send, onFailed, onIdle }: VerdictQueueOptions) {
  let waiting = new Map<string, ReviewVerdict | null>()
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
          } catch (error) {
            onFailed(ids.filter((id) => !waiting.has(id)), error)
          }
        }
      }
    }
    isSending = false
    onIdle()
  }

  return (verdicts: Verdicts) => {
    for (const [id, verdict] of verdicts) waiting.set(id, verdict)
    if (!isSending && waiting.size > 0) void run()
  }
}
