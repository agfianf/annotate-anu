import { Choice } from '@/components/ui/Choice'
import { FilterMenu } from '@/components/ui/FilterMenu'
import { Search } from '@/components/ui/icons'
import Toggle from '@/components/Toggle'
import type { MemberUserInfo, Task } from '@/lib/api-client'
import { JOB_STATUSES, statusLabel } from '@/lib/status'
import { NO_FILTER, NOBODY, peopleOf, personName, SORTS, sortKey, type TaskFilter, type TaskSort } from './task-list'

export type TasksView = 'table' | 'kanban'

interface TasksBarProps {
  /** All tasks, whatever the filter: it offers only what is there. */
  tasks: Task[]
  /** How many are left with the filter on. */
  shown: number
  userId?: string
  filter: TaskFilter
  onFilterChange: (filter: TaskFilter) => void
  sort: TaskSort
  onSortChange: (sort: TaskSort) => void
  view: TasksView
  onViewChange: (view: TasksView) => void
  includeArchived: boolean
  onIncludeArchivedChange: (includeArchived: boolean) => void
}

/** The line above the tasks: what to show, in which order, and as a list or a board. */
export function TasksBar({ tasks, shown, userId, filter, onFilterChange, sort, onSortChange, view, onViewChange, includeArchived, onIncludeArchivedChange }: TasksBarProps) {
  const isFiltered = Object.values(filter).some(Boolean)
  const statuses = JOB_STATUSES.filter((status) => status === filter.status || tasks.some((task) => task.status === status))
  const people = new Map<string, MemberUserInfo>()
  for (const task of tasks) for (const person of peopleOf(task)) people.set(person.id, person)
  const named = [...people.values()].sort((a, b) => Number(b.id === userId) - Number(a.id === userId) || personName(a).localeCompare(personName(b)))

  return (
    <div className="flex flex-wrap items-center gap-2 bg-canvas px-4 py-3 lg:sticky lg:top-[69px] lg:z-20">
      <label className="relative min-w-36 flex-1 @max-[480px]:basis-full @min-[480px]:max-w-80">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500" />
        <input
          type="search"
          aria-label="Find a task"
          placeholder="Find a task"
          value={filter.text}
          onChange={(event) => onFilterChange({ ...filter, text: event.target.value })}
          onKeyDown={(event) => {
            // Escape empties the field first, and only then closes the details.
            if (event.key !== 'Escape' || !filter.text) return
            event.preventDefault()
            onFilterChange({ ...filter, text: '' })
          }}
          className="field h-9 !py-0 !pl-9 text-sm"
        />
      </label>
      <FilterMenu
        count={[filter.status, filter.person, includeArchived].filter(Boolean).length}
        onClear={() => {
          onFilterChange({ ...NO_FILTER, text: filter.text })
          onIncludeArchivedChange(false)
        }}
      >
        <Choice isField label="Status" value={filter.status} onChange={(status) => onFilterChange({ ...filter, status })}>
          <option value="">Any status</option>
          {statuses.map((status) => (
            <option key={status} value={status}>{statusLabel(status)}</option>
          ))}
        </Choice>
        <Choice isField label="Assigned to" value={filter.person} onChange={(person) => onFilterChange({ ...filter, person })}>
          <option value="">Anyone</option>
          <option value={NOBODY}>Nobody yet</option>
          {named.map((person) => (
            <option key={person.id} value={person.id}>{personName(person)}{person.id === userId && ' (you)'}</option>
          ))}
        </Choice>
        <Toggle checked={includeArchived} onChange={onIncludeArchivedChange} label="Show archived" size="sm" />
      </FilterMenu>
      <span className="sr-only" aria-live="polite">{isFiltered && `${shown.toLocaleString()} of ${tasks.length.toLocaleString()} tasks`}</span>

      <div className="ml-auto flex items-center gap-2 @max-[480px]:ml-0">
        <Choice label="View" value={view} onChange={(next) => onViewChange(next as TasksView)}>
          <option value="table">List</option>
          <option value="kanban">Board</option>
        </Choice>
        <Choice label="Sort by" value={sortKey(sort)} onChange={(key) => onSortChange(SORTS.find((other) => sortKey(other) === key)!)}>
          {SORTS.map((option) => (
            <option key={sortKey(option)} value={sortKey(option)}>{option.name}</option>
          ))}
        </Choice>
      </div>
    </div>
  )
}
