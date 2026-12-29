/** What the list and the board of tasks have in common: which tasks to show, in which order and under which split. */

import type { MemberUserInfo, Task } from '../../lib/api-client'
import { isFinished, JOB_STATUSES } from '../../lib/status.ts'
import type { ColumnStats, KanbanTaskWithStats } from '../kanban/types'

export type SortField = 'created_at' | 'updated_at' | 'name' | 'status' | 'assignee' | 'progress'
export type SortOrder = 'asc' | 'desc'
export interface TaskSort {
  field: SortField
  order: SortOrder
}

export const SORTS: (TaskSort & { name: string })[] = [
  { field: 'created_at', order: 'desc', name: 'Newest first' },
  { field: 'created_at', order: 'asc', name: 'Oldest first' },
  { field: 'updated_at', order: 'desc', name: 'Last changed first' },
  { field: 'updated_at', order: 'asc', name: 'Longest unchanged first' },
  { field: 'name', order: 'asc', name: 'Name, A to Z' },
  { field: 'name', order: 'desc', name: 'Name, Z to A' },
  { field: 'status', order: 'asc', name: 'Status, first steps first' },
  { field: 'status', order: 'desc', name: 'Status, last steps first' },
  { field: 'assignee', order: 'asc', name: 'Assigned to, A to Z' },
  { field: 'assignee', order: 'desc', name: 'Assigned to, Z to A' },
  { field: 'progress', order: 'asc', name: 'Least done first' },
  { field: 'progress', order: 'desc', name: 'Most done first' },
]

/** One word for a field and its order, for a list of choices. */
export const sortKey = ({ field, order }: TaskSort) => `${field}:${order}`

/** The person filter for tasks that nobody works on. */
export const NOBODY = 'nobody'

export interface TaskFilter {
  text: string
  status: string
  /** A user id, or `NOBODY`. */
  person: string
}

export const NO_FILTER: TaskFilter = { text: '', status: '', person: '' }

export const personName = (person: MemberUserInfo | null | undefined): string => person?.full_name || person?.username || ''

/** Who the task is assigned to, then everyone its jobs are assigned to. */
export function peopleOf(task: Task): MemberUserInfo[] {
  const people = [...(task.assignee ? [task.assignee] : []), ...(task.job_assignees ?? [])]
  return people.filter(({ id }, index) => people.findIndex((person) => person.id === id) === index)
}

/** Who works on the task, in one line: the assignee, or else whoever has its jobs. */
export function assigneesOf(task: Task): string {
  const [first, ...others] = peopleOf(task)
  if (!first) return task.assignee_id ? 'assigned' : 'nobody assigned yet'
  return `assigned to ${personName(first)}${others.length > 0 ? ` and ${others.length} more` : ''}`
}

/** Finished work has no images left, even when some of them had nothing to mark. */
export const doneImages = (task: Pick<Task, 'status' | 'annotated_images' | 'total_images'>): number =>
  isFinished(task.status) ? task.total_images : task.annotated_images

export function filterTasks(tasks: Task[], { text, status, person }: TaskFilter): Task[] {
  const words = text.trim().toLowerCase()
  return tasks.filter(
    (task) =>
      (!words || `${task.name} #${task.id} ${task.description ?? ''}`.toLowerCase().includes(words)) &&
      (!status || task.status === status) &&
      (!person ||
        (person === NOBODY
          ? !task.assignee_id && peopleOf(task).length === 0
          : task.assignee_id === person || peopleOf(task).some(({ id }) => id === person)))
  )
}

const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
const byTime = (a: string, b: string) => new Date(a).getTime() - new Date(b).getTime()
const share = (task: Task) => (task.total_images > 0 ? doneImages(task) / task.total_images : 0)

const COMPARE: Record<SortField, (a: Task, b: Task) => number> = {
  created_at: (a, b) => byTime(a.created_at, b.created_at),
  updated_at: (a, b) => byTime(a.updated_at, b.updated_at),
  name: (a, b) => byText(a.name, b.name),
  status: (a, b) => JOB_STATUSES.indexOf(a.status) - JOB_STATUSES.indexOf(b.status),
  assignee: (a, b) => byText(personName(a.assignee), personName(b.assignee)),
  progress: (a, b) => share(a) - share(b),
}

export function sortTasks<T extends Task>(tasks: T[], { field, order }: TaskSort): T[] {
  const direction = order === 'asc' ? 1 : -1
  // Equal ones keep the newest first.
  return [...tasks].sort((a, b) => direction * COMPARE[field](a, b) || b.id - a.id)
}

export function groupBySplit<T extends Task>(tasks: T[]): Record<'train' | 'val' | 'test' | 'null', T[]> {
  const groups = { train: [] as T[], val: [] as T[], test: [] as T[], null: [] as T[] }
  for (const task of tasks) groups[task.split ?? 'null'].push(task)
  return groups
}

export function statsOf(tasks: KanbanTaskWithStats[]): ColumnStats {
  const sum = (count: (task: KanbanTaskWithStats) => number) => tasks.reduce((total, task) => total + count(task), 0)
  return {
    taskCount: tasks.length,
    imageCount: sum((task) => task.total_images),
    doneCount: sum(doneImages),
    jobCount: tasks.every((task) => task.job_count !== undefined) ? sum((task) => task.job_count ?? 0) : undefined,
  }
}

/** How many pictures to ask for. The list and the board ask for the same number, so that one answer serves both. */
export const ROW_PICTURES = 4

/** The ids to ask pictures for together, by task. They go by id over all tasks, so that sorting and filtering ask for nothing again. */
export function pictureBatches(tasks: Pick<Task, 'id'>[], size: number): Map<number, number[]> {
  const ids = tasks.map(({ id }) => id).sort((a, b) => a - b)
  return new Map(ids.map((id, index) => [id, ids.slice(index - (index % size), index - (index % size) + size)]))
}

const FIELD_KEY = 'kanban-sort-field'
const ORDER_KEY = 'kanban-sort-order'

/** The order chosen last, for the list and the board alike. */
export function readSort(): TaskSort {
  try {
    const field = localStorage.getItem(FIELD_KEY) ?? ''
    const order = localStorage.getItem(ORDER_KEY) === 'asc' ? 'asc' : 'desc'
    const known = SORTS.find((sort) => sort.field === field && sort.order === order)
    if (known) return { field: known.field, order }
  } catch {
    // Private mode: the usual order.
  }
  return { field: 'created_at', order: 'desc' }
}

export function writeSort({ field, order }: TaskSort) {
  try {
    localStorage.setItem(FIELD_KEY, field)
    localStorage.setItem(ORDER_KEY, order)
  } catch {
    // Private mode or a full store: the usual order next time.
  }
}
