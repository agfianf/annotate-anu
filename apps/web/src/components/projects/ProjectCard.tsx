import { Link } from '@tanstack/react-router'
import { memo } from 'react'
import { Avatar } from '@/components/ui/Avatar'
import { Archive, ArchiveRestore, Trash2 } from '@/components/ui/icons'
import { ProgressBar } from '@/components/ui/ProgressBar'
import type { Project } from '@/lib/api-client'
import { formatDate, plural } from '@/lib/format'
import type { ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ProjectLabels } from './ProjectLabels'
import { ProjectMenu } from './ProjectMenu'
import { ProjectShape } from './ProjectShape'

export type ProjectAction = 'archive' | 'restore' | 'delete'

/** Four cards a row at 1440 px, one on a phone. */
export const PROJECT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-1.5'

interface ProjectCardProps {
  project: Project
  /** Undefined while it loads, null when the server has none to give. */
  overview: ProjectOverview | null | undefined
  /** Given to those who may archive, restore and delete it. */
  onAction?: (action: ProjectAction, project: Project) => void
}

/** Cards far from the window are not drawn, and their shapes rest. */
const CARD = 'relative flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white px-3 pb-2.5 pt-3 [contain-intrinsic-size:auto_142px] [content-visibility:auto]'

export const ProjectCard = memo(function ProjectCard({ project, overview, onAction }: ProjectCardProps) {
  const { id, name, description, is_archived: isArchived } = project
  const created = `created ${formatDate(project.created_at)}`
  return (
    <li
      className={cn(
        CARD,
        'group outline-2 outline-offset-2 outline-transparent transition-[border-color,box-shadow] duration-150 hover:border-brand-400 hover:shadow-md has-[h2_a:focus-visible]:outline-brand-600 motion-reduce:transition-none',
        isArchived && 'bg-gray-50'
      )}
    >
      <div className="flex min-h-12 items-start gap-2.5">
        <ProjectShape id={id} isArchived={isArchived} />
        <div className="min-w-0 flex-1 self-center">
          <h2 className="text-sm font-semibold leading-5 text-gray-900">
            {/* The link covers the card, so the whole card opens the project. Only the menu lies above it. Reached with the keyboard, it scrolls clear of the bars on top. */}
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId: String(id) }}
              title={`${name}, ${created}`}
              aria-label={name}
              className="line-clamp-2 scroll-mt-20 [overflow-wrap:anywhere] after:absolute after:inset-0 after:z-[1] focus-visible:outline-none lg:scroll-mt-40"
            >
              {name}
            </Link>
          </h2>
          <p title={description || undefined} className="truncate text-xs leading-[18px] text-gray-600">
            {description || 'No description'}
          </p>
        </div>
        {onAction && (
          <ProjectMenu
            name={name}
            className="relative z-[2] -mr-1.5 -mt-1.5 size-8 scroll-mt-36 lg:scroll-mt-40"
            items={
              isArchived
                ? [
                    { icon: <ArchiveRestore />, name: 'Restore', onClick: () => onAction('restore', project) },
                    { icon: <Trash2 />, name: 'Delete for good', isDanger: true, onClick: () => onAction('delete', project) },
                  ]
                : [{ icon: <Archive />, name: 'Archive', onClick: () => onAction('archive', project) }]
            }
          />
        )}
      </div>
      <div className="mt-auto pt-2.5 text-xs leading-4 tabular-nums text-gray-600">
        <div className="mb-2 flex h-5 items-center gap-2">
          {isArchived && <span className="flex h-5 shrink-0 items-center rounded bg-gray-200 px-1.5 text-[11px] font-medium text-gray-800">Archived</span>}
          {overview && (overview.labels.length > 0 ? <ProjectLabels labels={overview.labels} className="min-w-0 flex-1" /> : <span className="flex-1">No labels yet</span>)}
          {overview && <People overview={overview} />}
        </div>
        {overview === undefined ? (
          <NumbersLoading />
        ) : overview === null ? (
          <p>
            #{id}, {created}
          </p>
        ) : (
          <>
            <ProgressBar done={overview.annotated_images} total={overview.total_images} className="h-1" />
            <p className="mt-1.5 flex justify-between gap-3">
              <span>{overview.total_images > 0 ? `${overview.annotated_images.toLocaleString()} of ${plural(overview.total_images, 'image')} done` : 'No images yet'}</span>
              <span className="shrink-0">
                #{id}, {plural(overview.task_count, 'task')}
              </span>
            </p>
          </>
        )}
      </div>
    </li>
  )
})

/** The first three people, and how many more there are. */
function People({ overview: { members, member_count: count } }: { overview: ProjectOverview }) {
  if (members.length === 0) return null
  const shown = members.slice(0, 3)
  return (
    <ul aria-label="People" className="flex shrink-0 gap-0.5">
      {shown.map(({ id, name }) => (
        <li key={id} className="flex">
          <Avatar name={name} isNamed className="size-5 text-[9px]" />
        </li>
      ))}
      {count > shown.length && (
        <li className="flex h-5 min-w-5 items-center justify-center rounded-full bg-gray-100 px-1 text-[9px] font-semibold text-gray-700">
          +{(count - shown.length).toLocaleString()}
          <span className="sr-only"> more</span>
        </li>
      )}
    </ul>
  )
}

function NumbersLoading() {
  return (
    <div aria-hidden="true">
      <div className="skeleton h-1" />
      <div className="mt-1.5 flex h-4 items-center justify-between">
        <div className="skeleton h-3 w-32" />
        <div className="skeleton h-3 w-14" />
      </div>
    </div>
  )
}

/** The place of a card while the list loads. */
export function ProjectCardLoading() {
  return (
    <div className={CARD}>
      <div className="flex min-h-12 items-center gap-2.5">
        <div className="skeleton size-12 rounded-md" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-3.5 w-1/2" />
          <div className="skeleton h-3 w-2/3" />
        </div>
      </div>
      <div className="mb-2 mt-2.5 flex h-5 items-center">
        <div className="skeleton h-4 w-2/5" />
      </div>
      <NumbersLoading />
    </div>
  )
}
