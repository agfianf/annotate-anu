import { Link } from '@tanstack/react-router'
import { memo, type RefCallback } from 'react'
import { Avatar } from '@/components/ui/Avatar'
import { Archive, ArchiveRestore, Trash2 } from '@/components/ui/icons'
import { ProgressBar } from '@/components/ui/ProgressBar'
import type { Project } from '@/lib/api-client'
import { formatDate, plural } from '@/lib/format'
import type { PreviewPicture, ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ProjectCover } from './ProjectCover'
import { ProjectMenu } from './ProjectMenu'

export type ProjectAction = 'archive' | 'restore' | 'delete'

interface ProjectCardProps {
  project: Project
  /** Undefined while it loads, null when the server has none to give. */
  overview: ProjectOverview | null | undefined
  pictures: PreviewPicture[] | undefined
  isNear: boolean
  /** Whether the user may archive, restore and delete it. */
  canManage: boolean
  onAction: (action: ProjectAction, project: Project) => void
  /** Follows whether the card is near the window. */
  watch: RefCallback<HTMLElement>
}

const NO_LABELS: ProjectOverview['labels'] = []

const CARD = 'relative flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white'

export const ProjectCard = memo(function ProjectCard({ project, overview, pictures, isNear, canManage, onAction, watch }: ProjectCardProps) {
  const { id, name, description, is_archived: isArchived } = project
  const created = `created ${formatDate(project.created_at)}`
  return (
    <li
      ref={watch}
      data-project={id}
      className={cn(
        CARD,
        'outline-2 outline-offset-2 outline-transparent transition-[border-color,box-shadow] duration-150 hover:border-brand-400 hover:shadow-md has-[h2_a:focus-visible]:outline-brand-600 motion-reduce:transition-none',
        isArchived && 'bg-gray-50'
      )}
    >
      <div className="flex flex-1 flex-col px-3.5 pb-3 pt-[11px]">
        <div className="flex min-h-6 items-start gap-1.5">
          <h2 className="min-w-0 flex-1 text-[15px] font-semibold leading-[21px] text-gray-900">
            {/* The link covers the card, so the whole card opens the project. Only the menu lies above it. Reached with the keyboard, it scrolls clear of the bars on top. */}
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId: String(id) }}
              title={`${name}, ${created}`}
              aria-label={name}
              className="line-clamp-2 scroll-mt-20 [overflow-wrap:anywhere] after:absolute after:inset-0 after:z-[1] focus-visible:outline-none lg:scroll-mt-80"
            >
              {name}
            </Link>
          </h2>
          {overview && <People overview={overview} />}
          {canManage && (
            <ProjectMenu
              name={name}
              className="relative z-[2] -my-1.5 -mr-2 size-8 scroll-mt-36 lg:scroll-mt-20"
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
        <p className="line-clamp-2 text-[13px] leading-5 text-gray-600 [overflow-wrap:anywhere]">{description || 'No description'}</p>
        <div className="mt-auto pt-2.5 text-xs leading-4 tabular-nums text-gray-600">
          {overview === undefined ? (
            <NumbersLoading />
          ) : overview === null ? (
            <p>
              #{id}, {created}
            </p>
          ) : (
            <>
              <ProgressBar done={overview.annotated_images} total={overview.total_images} />
              <p className="mt-[7px] flex justify-between gap-3">
                <span>{overview.total_images > 0 ? `${overview.annotated_images.toLocaleString()} of ${plural(overview.total_images, 'image')} done` : 'No images yet'}</span>
                <span className="shrink-0">
                  #{id}, {plural(overview.task_count, 'task')}
                </span>
              </p>
            </>
          )}
        </div>
      </div>
      <ProjectCover
        className="order-first"
        pictures={pictures}
        labels={overview?.labels ?? NO_LABELS}
        imageCount={overview?.total_images}
        isNear={isNear}
        isArchived={isArchived}
      />
    </li>
  )
})

/** The first four people, and how many more there are. */
function People({ overview: { members, member_count: count } }: { overview: ProjectOverview }) {
  if (members.length === 0) return null
  return (
    <ul aria-label="People" className="flex shrink-0 gap-1">
      {members.map(({ id, name }) => (
        <li key={id} className="flex">
          <Avatar name={name} isNamed />
        </li>
      ))}
      {count > members.length && (
        <li className="flex h-6 min-w-6 items-center justify-center rounded-full bg-gray-100 px-1 text-[10px] font-semibold tabular-nums text-gray-700">
          +{(count - members.length).toLocaleString()}
          <span className="sr-only"> more</span>
        </li>
      )}
    </ul>
  )
}

function NumbersLoading() {
  return (
    <div aria-hidden="true">
      <div className="skeleton h-[5px]" />
      <div className="mt-[7px] flex h-4 items-center justify-between">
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
      <div className="skeleton aspect-[444/226] !rounded-none" />
      <div className="px-3.5 pb-3 pt-[11px]">
        <div className="flex h-6 items-center">
          <div className="skeleton h-4 w-1/2" />
        </div>
        <div className="flex h-5 items-center">
          <div className="skeleton h-3 w-2/3" />
        </div>
        <div className="pt-2.5">
          <NumbersLoading />
        </div>
      </div>
    </div>
  )
}
