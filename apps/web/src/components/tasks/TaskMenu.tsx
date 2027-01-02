import { COLUMN_CONFIGS } from '@/components/kanban/types'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'
import { Archive, ArchiveRestore, Info, Pentagon, Trash2 } from '@/components/ui/icons'
import type { Task } from '@/lib/api-client'
import type { TaskActions } from './types'

type TaskMenuProps = { task: Task; /** Opens them next to the list. */ onDetails: (taskId: number) => void } & Pick<TaskActions, 'canManage' | 'onSplitChange' | 'onSimplify' | 'onArchiveToggle' | 'onDelete'>

const SPLITS = [COLUMN_CONFIGS.train, COLUMN_CONFIGS.val, COLUMN_CONFIGS.test, COLUMN_CONFIGS.null]

/** The details of a task, and what can be changed about it without opening it. */
export function TaskMenu({ task, canManage, onDetails, onSplitChange, onSimplify, onArchiveToggle, onDelete }: TaskMenuProps) {
  const first: ActionItem[] = [{ name: canManage ? 'Details and assignee' : 'Details', icon: <Info />, onClick: () => onDetails(task.id) }]
  if (onSimplify) first.push({ name: 'Simplify polygons', icon: <Pentagon />, onClick: () => onSimplify(task) })
  const splits = canManage ? SPLITS.map(({ key, title }): ActionItem => ({ name: title, isChosen: key === task.split, onClick: () => key !== task.split && void onSplitChange(task.id, key) })) : []
  const last: ActionItem[] = []
  if (onArchiveToggle) {
    last.push({ name: task.is_archived ? 'Restore' : 'Archive', icon: task.is_archived ? <ArchiveRestore /> : <Archive />, onClick: () => onArchiveToggle(task) })
    if (onDelete && task.is_archived) last.push({ name: 'Delete for good', icon: <Trash2 />, isDanger: true, onClick: () => onDelete(task) })
  }
  return <ActionsMenu className="size-8" label={`More for ${task.name}`} items={[{ items: first }, { title: 'Split', items: splits }, { items: last }]} />
}
