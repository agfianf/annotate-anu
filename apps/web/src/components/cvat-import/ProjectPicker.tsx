import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { SearchField } from '@/components/project-config/ListParts'
import { Button } from '@/components/ui/button'
import { Search } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/PageState'
import type { CvatProject } from '@/lib/cvat-import-client'
import { formatRelativeTime } from '@/lib/format'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'

interface ProjectPickerProps {
  projects: CvatProject[]
  chosen: ReadonlySet<number>
  onChoose: (chosen: ReadonlySet<number>) => void
}

const GRID = 'grid grid-cols-[16px_minmax(0,1fr)] items-center gap-x-3 px-4 sm:grid-cols-[16px_minmax(0,1fr)_72px_88px_104px]'

/** The projects on the CVAT server. Those that came over before cannot be chosen again. */
export function ProjectPicker({ projects, chosen, onChoose }: ProjectPickerProps) {
  const [search, setSearch] = useState('')
  const all = useRef<HTMLInputElement>(null)
  const query = search.trim().toLowerCase()
  const shown = projects.filter(({ id, name }) => name.toLowerCase().includes(query) || String(id) === query)
  const free = shown.filter(({ project_id }) => project_id === null)
  const chosenHere = free.filter(({ id }) => chosen.has(id)).length

  useEffect(() => {
    if (all.current) all.current.indeterminate = chosenHere > 0 && chosenHere < free.length
  }, [chosenHere, free.length])

  const set = (ids: number[], isOn: boolean) => {
    const next = new Set(chosen)
    for (const id of ids) {
      if (isOn) next.add(id)
      else next.delete(id)
    }
    onChoose(next)
  }

  return (
    <div className="surface @container overflow-hidden">
      <div className="flex min-h-[52px] flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2">
        <SearchField label="Find a project" value={search} onChange={setSearch} />
        <p role="status" className="ml-auto text-xs tabular-nums text-gray-600">
          {plural(projects.length, 'project')} on the server
        </p>
      </div>
      <label className={cn(GRID, 'h-8 cursor-pointer border-b border-gray-200 bg-gray-100 text-xs font-medium text-gray-600')}>
        <input ref={all} type="checkbox" checked={free.length > 0 && chosenHere === free.length} disabled={free.length === 0} onChange={({ target }) => set(free.map(({ id }) => id), target.checked)} aria-label={query ? 'Choose all that match' : 'Choose all projects'} className="size-4 accent-brand-600" />
        <span>Project</span>
        <span className="text-right max-sm:hidden">Tasks</span>
        <span className="text-right max-sm:hidden">Images</span>
        <span className="text-right max-sm:hidden">Changed</span>
      </label>
      {shown.length === 0 ? (
        <EmptyState icon={Search} title={query ? `No project matches “${search.trim()}”` : 'This account sees no projects'} action={query && <Button variant="outline" onClick={() => setSearch('')}>Clear the search</Button>} />
      ) : (
        <ul className="max-h-[min(640px,calc(100dvh-300px))] divide-y divide-gray-200 overflow-y-auto">
          {shown.map((project) => {
            const { id, name, tasks, images, updated_at: changed, project_id: here } = project
            const row = (
              <>
                <input type="checkbox" checked={here === null && chosen.has(id)} disabled={here !== null} onChange={({ target }) => set([id], target.checked)} aria-label={here === null ? name : `${name}, here already`} className="size-4 accent-brand-600" />
                <span className="flex min-w-0 items-baseline gap-2">
                  <span title={name} className={cn('truncate text-sm font-medium', here === null ? 'text-gray-900' : 'text-gray-600')}>
                    {name}
                  </span>
                  {here !== null && (
                    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(here) }} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                      Here already
                    </Link>
                  )}
                </span>
                <span className="text-right text-xs tabular-nums text-gray-600 max-sm:hidden">{tasks.toLocaleString()}</span>
                <span className="text-right text-xs tabular-nums text-gray-600 max-sm:hidden">{images.toLocaleString()}</span>
                <span className="truncate text-right text-xs text-gray-600 max-sm:hidden">{changed && formatRelativeTime(changed)}</span>
                <span className="col-start-2 text-xs tabular-nums text-gray-600 sm:hidden">
                  {plural(tasks, 'task')} · {plural(images, 'image')}
                </span>
              </>
            )
            return (
              <li key={id}>
                {here === null ? <label className={cn(GRID, 'min-h-11 cursor-pointer py-2 transition-colors hover:bg-gray-50')}>{row}</label> : <div className={cn(GRID, 'min-h-11 py-2')}>{row}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
