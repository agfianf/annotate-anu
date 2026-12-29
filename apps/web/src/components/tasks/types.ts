import type { TableViewProps } from '@/components/table/types'

/** What can be done with one task, in the list and on the board. */
export type TaskActions = Omit<TableViewProps, 'tasks'>

/** What every row and card needs besides its task. */
export interface TaskRowContext extends TaskActions {
  /** The task whose details are open. */
  chosenId: number | null
  onChoose: (taskId: number) => void
  /** The ids that one request asks pictures for, by task. Empty when the server has no pictures. */
  batches: Map<number, number[]>
}
