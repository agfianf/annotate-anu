import type { AnnotationSaver } from './annotation-saver'

/** Savers outlive the annotation page: edits still on their way when the user leaves are finished, and found again when they return. Each belongs to the user who made the edits. */
const savers = new Map<string, { userId: string; saver: AnnotationSaver }>()

const of = (userId: string) => [...savers.values()].filter(kept => kept.userId === userId).map(({ saver }) => saver)
const pendingIn = (list: AnnotationSaver[]) => list.reduce((sum, saver) => sum + saver.getState().pending, 0)

export function saverFor(userId: string, jobId: string, create: () => AnnotationSaver): AnnotationSaver {
  const key = `${userId}\n${jobId}`
  const { saver } = savers.get(key) ?? { saver: create() }
  savers.set(key, { userId, saver })
  return saver
}

/** Number of edits that are not stored yet, of one user or of everybody. */
export const unsavedEdits = (userId?: string): number => pendingIn(userId === undefined ? [...savers.values()].map(({ saver }) => saver) : of(userId))

/** Try to store what the user has not stored yet. Rejects when that fails or takes too long; the edits are still there then. */
export async function saveEditsOf(userId: string, timeoutMs = 10_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The server takes too long to answer.')), timeoutMs) })
  try {
    await Promise.race([Promise.all(of(userId).map(saver => saver.flush())), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Forget the user's edits, stored or not. Nothing of them is sent any more. */
export function forgetEditsOf(userId: string): void {
  for (const [key, kept] of savers) {
    if (kept.userId !== userId) continue
    kept.saver.close()
    savers.delete(key)
  }
}
