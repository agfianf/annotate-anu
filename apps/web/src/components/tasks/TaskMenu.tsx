import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { COLUMN_CONFIGS } from '@/components/kanban/types'
import { Button } from '@/components/ui/button'
import { Archive, ArchiveRestore, Check, Info, MoreVertical, Trash2 } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import type { Task } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type { TaskActions } from './types'

type TaskMenuProps = { task: Task; /** Opens them next to the list. */ onDetails: (taskId: number) => void } & Pick<TaskActions, 'canManage' | 'onSplitChange' | 'onArchiveToggle' | 'onDelete'>

/** The details of a task, and what can be changed about it without opening it. */
export function TaskMenu(props: TaskMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const label = `More for ${props.task.name}`
  return (
    <>
      <Button ref={button} variant="ghost" size="icon" className="size-8" aria-label={label} title="More" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}>
        <MoreVertical />
      </Button>
      {anchor && <Menu {...props} label={label} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

const SPLITS = [COLUMN_CONFIGS.train, COLUMN_CONFIGS.val, COLUMN_CONFIGS.test, COLUMN_CONFIGS.null]
const HEIGHT = 312

function Menu({ task, canManage, onDetails, onSplitChange, onArchiveToggle, onDelete, label, anchor, onClose }: TaskMenuProps & { label: string; anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { top, bottom, right } = anchor.getBoundingClientRect()
    return { right: innerWidth - right, ...(bottom + HEIGHT < innerHeight || top < HEIGHT ? { top: bottom + 4 } : { bottom: innerHeight - top + 4 }) }
  })

  // The menu does not move with the page, so scrolling behind it closes it.
  useEffect(() => {
    window.addEventListener('scroll', onClose, true)
    return () => window.removeEventListener('scroll', onClose, true)
  })

  const item = (name: string, icon: ReactNode, onClick: () => void, options: { isDanger?: boolean; isChecked?: boolean } = {}) => (
    <button
      type="button"
      role={options.isChecked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={options.isChecked}
      onClick={() => {
        onClose()
        onClick()
      }}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 [&_svg]:size-4 [&_svg]:shrink-0',
        options.isDanger ? 'text-red-700 hover:bg-red-50' : 'text-gray-800 hover:bg-gray-100'
      )}
    >
      {icon}
      {name}
      {options.isChecked && <Check className="ml-auto text-brand-600" />}
    </button>
  )

  return createPortal(
    <div ref={element} role="menu" aria-label={label} onKeyDown={onMenuKeyDown} style={position} className="fixed z-[9999] min-w-52 rounded-lg border border-gray-200 bg-white py-1 shadow-xl">
      <div role="none">{item(canManage ? 'Details and assignee' : 'Details', <Info />, () => onDetails(task.id))}</div>
      {canManage && (
        <div role="group" aria-label="Split" className="mt-1 border-t border-gray-200 pt-1">
          <p aria-hidden="true" className="px-3 pb-1 pt-1.5 text-xs text-gray-600">Split</p>
          {SPLITS.map(({ key, title, icon: Icon, iconClassName }) => (
            <div key={title} role="none">
              {item(title, <Icon className={iconClassName} />, () => key !== task.split && void onSplitChange(task.id, key), { isChecked: key === task.split })}
            </div>
          ))}
        </div>
      )}
      {onArchiveToggle && (
        <div role="none" className="mt-1 border-t border-gray-200 pt-1">
          {item(task.is_archived ? 'Restore' : 'Archive', task.is_archived ? <ArchiveRestore /> : <Archive />, () => onArchiveToggle(task))}
          {onDelete && task.is_archived && item('Delete for good', <Trash2 />, () => onDelete(task), { isDanger: true })}
        </div>
      )}
    </div>,
    document.body
  )
}
