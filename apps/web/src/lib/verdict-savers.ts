import type { ReviewFlow } from './review-flow'

/** Reviews whose verdicts are not all saved outlive their page: when a session ends, they wait here for the same person to sign in again. Each belongs to the user who judged. */
interface Kept {
  userId: string
  flow: ReviewFlow
}
const flows = new Map<string, Kept>()

const keyOf = (userId: string, sessionId: string) => `${userId}\n${sessionId}`
const of = (userId: string | undefined) => [...flows.values()].filter((kept) => userId === undefined || kept.userId === userId).map(({ flow }) => flow)

/** The review as this user left it when something in it is not saved yet, or a new one. */
export function flowFor(userId: string, sessionId: string, create: () => ReviewFlow): ReviewFlow {
  const kept = flows.get(keyOf(userId, sessionId))?.flow
  return kept && kept.unsaved > 0 ? kept : create()
}

/** Counts the verdicts of an open review as this user's. The answer is for when the page closes: the review is forgotten then as soon as all of it is saved. */
export function holdFlow(userId: string, sessionId: string, flow: ReviewFlow): () => void {
  const key = keyOf(userId, sessionId)
  const kept = { userId, flow }
  flows.set(key, kept)
  return () => {
    const forget = () => {
      if (flow.unsaved > 0) return
      stop()
      if (flows.get(key) === kept) flows.delete(key)
    }
    const stop = flow.subscribe(forget)
    forget()
  }
}

/** Number of verdicts that are not saved yet, of one user or of everybody. */
export const unsavedVerdicts = (userId?: string): number => of(userId).reduce((sum, flow) => sum + flow.unsaved, 0)

/** Sends what could not be saved once more. */
export function retryVerdictsOf(userId: string): void {
  for (const flow of of(userId)) flow.retry()
}

/** Tries to save what the user has not saved yet. Rejects when that fails or takes too long; the verdicts are still there then. */
export async function saveVerdictsOf(userId: string, timeoutMs = 10_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The server takes too long to answer.')), timeoutMs)
  })
  const save = async (flow: ReviewFlow) => {
    flow.retry()
    if (!(await flow.settle())) throw flow.saveError
  }
  try {
    await Promise.race([Promise.all(of(userId).map(save)), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Forgets the user's verdicts that are not saved. Nothing of them is sent any more. */
export function forgetVerdictsOf(userId: string): void {
  for (const [key, kept] of flows) {
    if (kept.userId !== userId) continue
    kept.flow.discard()
    flows.delete(key)
  }
}
