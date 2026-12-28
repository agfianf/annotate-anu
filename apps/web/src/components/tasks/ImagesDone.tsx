import { ProgressLine } from '@/components/ui/ProgressBar'
import { isFinished } from '@/lib/status'

interface Work {
  status: string
  annotated_images: number
  total_images: number
}

/** How far a task is. Finished work with empty images shows no share, since those may have had nothing to mark. */
export function ImagesDone({ work: { status, annotated_images: done, total_images: total } }: { work: Work }) {
  const count = `${done.toLocaleString()} of ${total.toLocaleString()}`
  if (total === 0) return <p className="text-xs leading-4 text-gray-600">No images yet</p>
  if (isFinished(status) && done < total) return <p className="text-xs leading-4 tabular-nums text-gray-600">{count} with annotations</p>
  return <ProgressLine done={done} total={total} />
}
