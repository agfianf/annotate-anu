import type { Task } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { DETAILS_ID } from './task-focus'

/** The name of a task, and the way to it for the keyboard: Enter clicks the row around it, and once more goes into the details. */
export function TaskName({ task, isChosen, className }: { task: Task; isChosen: boolean; className?: string }) {
  return (
    <button
      type="button"
      data-task={task.id}
      aria-current={isChosen || undefined}
      title={task.name}
      onClick={(event) => {
        if (!isChosen || event.detail > 0) return
        event.stopPropagation()
        document.getElementById(DETAILS_ID)?.focus()
      }}
      className={cn('min-w-0 scroll-mb-8 scroll-mt-44 truncate lg:scroll-mt-28 rounded text-left text-sm font-semibold leading-5 text-gray-900 focus-visible:-outline-offset-1', className)}
    >
      {task.name}
    </button>
  )
}
