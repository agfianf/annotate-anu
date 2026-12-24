import { useBlocker } from '@tanstack/react-router'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import type { ReviewFlow } from '@/lib/review-flow'

/** How long leaving waits for the last verdicts before it asks. */
const PATIENCE_MS = 3000

/** Leaving a review for another page. Verdicts on their way are waited for, those that failed are tried once more, and only when that does not work the person is asked. Closing the tab is asked about by the review itself. */
export function UnsavedVerdicts({ sessionId, flow }: { sessionId: string; flow: ReviewFlow }) {
  const [count, setCount] = useState(1)
  const save = () => {
    flow.retry()
    return flow.settle()
  }
  const blocker = useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      // The results and the images of one review are the same page, which keeps its verdicts.
      const isSameReview = current.pathname === next.pathname && (next.search as { sessionId?: unknown }).sessionId === sessionId
      if (isSameReview || flow.unsaved === 0) return false
      const isSaved = await Promise.race([save(), new Promise<false>((resolve) => setTimeout(() => resolve(false), PATIENCE_MS))])
      if (isSaved || flow.unsaved === 0) return false
      setCount(flow.unsaved)
      return true
    },
    withResolver: true,
    enableBeforeUnload: false,
  })

  return (
    <UnsavedChangesDialog
      isOpen={blocker.status === 'blocked'}
      pendingCount={count}
      onSave={async () => {
        if (await save()) blocker.proceed?.()
        else {
          setCount(flow.unsaved)
          toast.error('The verdicts could not be saved. Try again, or leave without them.', { id: 'verdict-not-saved' })
        }
      }}
      onDiscard={() => {
        toast.dismiss('verdict-not-saved')
        flow.discard()
        blocker.proceed?.()
      }}
      onCancel={() => blocker.reset?.()}
    />
  )
}
