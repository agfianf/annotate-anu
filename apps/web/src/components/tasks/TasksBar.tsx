import { Avatar } from '@/components/ui/Avatar'
import { Choice } from '@/components/ui/Choice'
import { FilterMenu } from '@/components/ui/FilterMenu'
import { SearchField } from '@/components/ui/SearchField'
import { Toolbar } from '@/components/ui/Toolbar'
import Toggle from '@/components/Toggle'
import type { MemberUserInfo, Task } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { JOB_STATUSES, statusDot, statusLabel } from '@/lib/status'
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
    <Toolbar className="lg:sticky lg:top-[69px] lg:z-20">
      <SearchField
        label="Find a task"
        value={filter.text}
        onChange={(text) => onFilterChange({ ...filter, text })}
        className="flex-1 @max-[480px]:basis-full @min-[480px]:max-w-80"
      />
      <FilterMenu
        count={[filter.status, filter.person, includeArchived].filter(Boolean).length}
        onClear={() => {
          onFilterChange({ ...NO_FILTER, text: filter.text })
          onIncludeArchivedChange(false)
        }}
      >
        <Choice
          isField
          label="Status"
          value={filter.status}
          onChange={(status) => onFilterChange({ ...filter, status })}
          options={[{ value: '', name: 'Any status' }, ...statuses.map((status) => ({ value: status, name: statusLabel(status), mark: <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', statusDot(status))} /> }))]}
        />
        <Choice
          isField
          label="Assigned to"
          search="Find a person"
          value={filter.person}
          onChange={(person) => onFilterChange({ ...filter, person })}
          options={[
            { value: '', name: 'Anyone' },
            { value: NOBODY, name: 'Nobody yet' },
            ...named.map((person) => ({ value: person.id, name: person.id === userId ? `${personName(person)} (you)` : personName(person), mark: <Avatar name={personName(person)} /> })),
          ]}
        />
        <Toggle checked={includeArchived} onChange={onIncludeArchivedChange} label="Show archived" size="sm" />
      </FilterMenu>
      <span className="sr-only" aria-live="polite">{isFiltered && `${shown.toLocaleString()} of ${tasks.length.toLocaleString()} tasks`}</span>

      <div className="ml-auto flex items-center gap-2 @max-[480px]:ml-0">
        <Choice label="View" value={view} onChange={(next) => onViewChange(next as TasksView)} options={[{ value: 'table', name: 'List' }, { value: 'kanban', name: 'Board' }]} />
        <Choice label="Sort by" value={sortKey(sort)} onChange={(key) => onSortChange(SORTS.find((other) => sortKey(other) === key)!)} options={SORTS.map((option) => ({ value: sortKey(option), name: option.name }))} />
      </div>
    </Toolbar>
  )
}
