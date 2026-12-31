import { ProgressBar, ProgressLine } from '@/components/ui/ProgressBar'
import { imagesNote, type Work } from './task-list'

/** How far a task or a job is. */
export function ImagesDone({ work }: { work: Work }) {
  const { annotated_images: done, total_images: total } = work
  const note = imagesNote(work)
  if (total === 0) return <p className="text-xs leading-4 text-gray-600">No images yet</p>
  if (!note) return <ProgressLine done={done} total={total} />
  return (
    <span className="block min-w-0" title={note}>
      <span className="sr-only">{note}</span>
      <span aria-hidden="true" className="type-figure mb-1.5 block truncate text-gray-900">
        {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}</span>
      </span>
      <ProgressBar done={done} total={total} isOver />
    </span>
  )
}
