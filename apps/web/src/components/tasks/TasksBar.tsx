import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, LayoutGrid, RefreshCw, Search, Table2 } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import Toggle from '@/components/Toggle'
import type { MemberUserInfo, Task } from '@/lib/api-client'
import { JOB_STATUSES, statusLabel } from '@/lib/status'
import { cn } from '@/lib/utils'
import { NO_FILTER, NOBODY, peopleOf, personName, SORTS, type SortField, type TaskFilter, type TaskSort } from './task-list'

export type TasksView = 'table' | 'kanban'

const VIEWS: { id: TasksView; label: string; icon: typeof Table2 }[] = [
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'kanban', label: 'Kanban', icon: LayoutGrid },
]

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
  isFetching: boolean
  onRefresh: () => void
}

/** The line above the tasks: what to show, in which order, and as a list or a board. */
export function TasksBar({ tasks, shown, userId, filter, onFilterChange, sort, onSortChange, view, onViewChange, includeArchived, onIncludeArchivedChange, isFetching, onRefresh }: TasksBarProps) {
  const isFiltered = Object.values(filter).some(Boolean)
  const statuses = JOB_STATUSES.filter((status) => status === filter.status || tasks.some((task) => task.status === status))
  const people = new Map<string, MemberUserInfo>()
  for (const task of tasks) for (const person of peopleOf(task)) people.set(person.id, person)
  const named = [...people.values()].sort((a, b) => Number(b.id === userId) - Number(a.id === userId) || personName(a).localeCompare(personName(b)))
  const { orders, ...sorting } = SORTS[sort.field]
  const reverse = orders.find((order) => order !== sort.order)!

  return (
    <div className="flex min-h-[52px] flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 @max-[480px]:gap-x-1.5 lg:sticky lg:top-[69px] lg:z-20">
      {tasks.length > 0 && (
        <>
          <label className="relative min-w-36 flex-1 @max-[480px]:basis-full @min-[480px]:max-w-56">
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
          <Choice label="Filter by status" value={filter.status} onChange={(status) => onFilterChange({ ...filter, status })}>
            <option value="">Any status</option>
            {statuses.map((status) => (
              <option key={status} value={status}>{statusLabel(status)}</option>
            ))}
          </Choice>
          <Choice label="Filter by person" value={filter.person} onChange={(person) => onFilterChange({ ...filter, person })}>
            <option value="">Anyone</option>
            <option value={NOBODY}>Nobody yet</option>
            {named.map((person) => (
              <option key={person.id} value={person.id}>{personName(person)}{person.id === userId && ' (you)'}</option>
            ))}
          </Choice>
          {isFiltered && (
            <Button variant="ghost" size="sm" className="px-2 text-brand-700" onClick={() => onFilterChange(NO_FILTER)}>
              Clear
            </Button>
          )}
          <span className="sr-only" aria-live="polite">{isFiltered && `${shown.toLocaleString()} of ${tasks.length.toLocaleString()} tasks`}</span>
        </>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2 @max-[480px]:contents">
        {tasks.length > 0 && (
          <div className="flex">
            <Choice label="Sort by" value={sort.field} onChange={(value) => onSortChange({ field: value as SortField, order: SORTS[value as SortField].orders[0] })} className="rounded-r-none">
              {Object.entries(SORTS).map(([field, { label }]) => (
                <option key={field} value={field}>{label}</option>
              ))}
            </Choice>
            <Button
              variant="outline"
              size="icon"
              className="-ml-px w-8 rounded-l-none"
              onClick={() => onSortChange({ ...sort, order: reverse })}
              aria-label={`Sorted ${sorting[sort.order]}. Change to ${sorting[reverse]}`}
              title={`Sorted ${sorting[sort.order]}`}
            >
              {sort.order === 'desc' ? <ArrowDown /> : <ArrowUp />}
            </Button>
          </div>
        )}
        <Toggle checked={includeArchived} onChange={onIncludeArchivedChange} label="Show archived" size="sm" />
        <div className="flex rounded-lg bg-tint/5 p-[3px] dark:bg-canvas" role="group" aria-label="View">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onViewChange(id)}
              aria-pressed={view === id}
              className={cn(
                'flex h-[30px] items-center gap-1.5 rounded-md px-2 text-[13px] @min-[480px]:px-2.5 font-medium transition-colors focus-visible:-outline-offset-2',
                view === id ? 'bg-white dark:bg-gray-200 text-brand-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon" onClick={onRefresh} aria-label="Refresh" title="Refresh">
          <RefreshCw className={isFetching ? 'animate-spin motion-reduce:animate-none' : ''} />
        </Button>
      </div>
    </div>
  )
}

function Choice({ label, value, onChange, className, children }: { label: string; value: string; onChange: (value: string) => void; className?: string; children: ReactNode }) {
  return (
    <span className="relative">
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-9 max-w-44 cursor-pointer appearance-none truncate rounded-lg border border-gray-300 bg-white pl-3 pr-8 text-sm font-medium text-gray-900 @max-[480px]:text-[13px] transition-colors [field-sizing:content] hover:border-brand-300',
          className
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-600" />
    </span>
  )
}
