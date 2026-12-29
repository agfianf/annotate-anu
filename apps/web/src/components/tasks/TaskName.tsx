import { Link } from '@tanstack/react-router'
import type { Task } from '@/lib/api-client'
import { cn } from '@/lib/utils'

interface TaskNameProps {
  task: Task
  projectId: string
  isChosen: boolean
  className?: string
}

/** The name of a task, which leads to its jobs. The link covers the row or card around it, so give that `relative`, and put what else can be pressed above it with `z-[2]`. */
export function TaskName({ task, projectId, isChosen, className }: TaskNameProps) {
  return (
    <Link
      to="/dashboard/projects/$projectId/tasks/$taskId"
      params={{ projectId, taskId: String(task.id) }}
      data-task={task.id}
      aria-current={isChosen || undefined}
      title={task.description ? `${task.name}\n${task.description}` : task.name}
      draggable={false}
      className={cn('min-w-0 scroll-mb-8 scroll-mt-44 truncate font-semibold leading-5 text-gray-900 after:absolute after:inset-0 after:z-[1] after:rounded-[inherit] focus-visible:outline-none lg:scroll-mt-36', className)}
    >
      {task.name}
    </Link>
  )
}
