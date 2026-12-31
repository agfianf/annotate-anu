import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { SearchField } from '@/components/ui/SearchField'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Search } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/PageState'
import { Toolbar } from '@/components/ui/Toolbar'
import type { CvatProject } from '@/lib/cvat-import-client'
import { formatRelativeTime } from '@/lib/format'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { StateDot } from './StateDot'

interface ProjectPickerProps {
  projects: CvatProject[]
  chosen: ReadonlySet<number>
  onChoose: (chosen: ReadonlySet<number>) => void
}

/** Projects that are here already have two more columns: that, and the way to them. */
const gridOf = (hasSomeHere: boolean) =>
  cn('grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-4 px-4 sm:px-6', hasSomeHere ? 'sm:grid-cols-[16px_minmax(0,1fr)_72px_88px_88px] lg:grid-cols-[16px_minmax(0,1fr)_72px_88px_96px_136px_88px]' : 'sm:grid-cols-[16px_minmax(0,1fr)_72px_88px] lg:grid-cols-[16px_minmax(0,1fr)_72px_88px_96px]')

/** The projects on the CVAT server. Those that came over before cannot be chosen again. */
export function ProjectPicker({ projects, chosen, onChoose }: ProjectPickerProps) {
  const [search, setSearch] = useState('')
  const all = useRef<HTMLInputElement>(null)
  const query = search.trim().toLowerCase()
  const shown = projects.filter(({ id, name }) => name.toLowerCase().includes(query) || String(id) === query)
  const free = shown.filter(({ project_id }) => project_id === null)
  const grid = gridOf(projects.some(({ project_id }) => project_id !== null))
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
    <>
      <Toolbar className="lg:sticky lg:top-[69px] lg:z-20">
        <SearchField label="Find a project" value={search} onChange={setSearch} className="w-full sm:w-80" />
        <p role="status" className="type-figure ml-auto text-gray-600">
          {query && `${shown.length.toLocaleString()} of `}
          {plural(projects.length, 'project')}
        </p>
      </Toolbar>
      <label className={cn(grid, 'type-column h-10 cursor-pointer border-b border-rule bg-band text-gray-600 lg:sticky lg:top-[122px] lg:z-10')}>
        <input ref={all} type="checkbox" checked={free.length > 0 && chosenHere === free.length} disabled={free.length === 0} onChange={({ target }) => set(free.map(({ id }) => id), target.checked)} aria-label={query ? 'Choose all that match' : 'Choose all projects'} className="size-4 accent-brand-600" />
        <span>Project</span>
        <span className="text-right max-sm:hidden">Tasks</span>
        <span className="text-right max-sm:hidden">Images</span>
        <span className="text-right max-lg:hidden">Changed</span>
      </label>
      {shown.length === 0 ? (
        <EmptyState icon={Search} title={query ? `No project matches “${search.trim()}”` : 'This account sees no projects'} action={query && <Button variant="outline" onClick={() => setSearch('')}>Clear the search</Button>} />
      ) : (
        <ul>
          {shown.map((project) => {
            const { id, name, tasks, images, updated_at: changed, project_id: here } = project
            const row = (
              <>
                <input type="checkbox" checked={here === null && chosen.has(id)} disabled={here !== null} onChange={({ target }) => set([id], target.checked)} aria-label={here === null ? name : `${name}, here already`} className="size-4 accent-brand-600" />
                <span className="min-w-0">
                  <span title={name} className={cn('type-name block truncate', here === null ? 'text-gray-900' : 'text-gray-600')}>
                    {name}
                  </span>
                  <span className={cn('block text-xs text-gray-600', here === null ? 'sm:hidden' : 'lg:hidden')}>
                    {here !== null && 'Here already'}
                    <span className="sm:hidden">
                      {here !== null && ', '}
                      {plural(tasks, 'task')}, {plural(images, 'image')}
                    </span>
                  </span>
                </span>
                <span className="type-figure text-right text-gray-900 max-sm:hidden">{tasks.toLocaleString()}</span>
                <span className="type-figure text-right text-gray-900 max-sm:hidden">{images.toLocaleString()}</span>
                <span className="type-figure truncate text-right text-gray-600 max-lg:hidden">{changed && formatRelativeTime(changed)}</span>
                {here !== null && (
                  <>
                    <StateDot state="here" text="Here already" className="pl-4 max-lg:hidden" />
                    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(here) }} aria-label={`Open ${name}`} className={buttonVariants({ variant: 'open', size: 'sm' })}>
                      Open
                    </Link>
                  </>
                )}
              </>
            )
            const look = cn(grid, 'min-h-[52px] py-2')
            return (
              <li key={id} className="border-b border-rule">
                {here === null ? <label className={cn(look, 'cursor-pointer transition-colors hover:bg-band', chosen.has(id) && 'bg-brand-50 hover:bg-brand-50')}>{row}</label> : <div className={look}>{row}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
