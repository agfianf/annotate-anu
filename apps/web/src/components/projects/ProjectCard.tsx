import { Link } from '@tanstack/react-router'
import { memo, useId, useRef, useState } from 'react'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'
import { Avatar } from '@/components/ui/Avatar'
import { buttonVariants } from '@/components/ui/button-variants'
import { Archive, ArchiveRestore, ChevronDown, Tags, Trash2 } from '@/components/ui/icons'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { StatusDot } from '@/components/ui/StatusDot'
import { usePopover } from '@/hooks/usePopover'
import type { Project } from '@/lib/api-client'
import { formatDate, plural } from '@/lib/format'
import type { ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ProjectShape } from './ProjectShape'
import { tagsThatFit } from './projectList'

export type ProjectAction = 'tags' | 'archive' | 'restore' | 'delete'

/** Three cards a row from 1280 px on, one on a phone. */
export const PROJECT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-6'

interface ProjectCardProps {
  project: Project
  /** Undefined while it loads, null when the server has none to give. */
  overview: ProjectOverview | null | undefined
  onAction?: (action: ProjectAction, project: Project) => void
  /** Whether the user may archive, restore and delete it. */
  canArchive?: boolean
  /** Shows only the projects with this tag. */
  onTag?: (tag: string) => void
}

/** The cards of a row are as high as the highest of them. What stands below the name keeps to the lower edge, so that the ways in form a line. */
const CARD = 'relative flex flex-col rounded-xs border border-rule bg-white p-6'
const HEAD = 'flex items-start gap-4'
const NAME = 'flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-0.5'
const LOWER = 'mt-auto pt-5'
const MIDDLE = 'flex h-7 items-center gap-2'
const FOOT = 'mt-4 flex h-9 items-center justify-between gap-6'
/** Above the link that covers the card. */
const ON_TOP = 'relative z-[2]'

export const ProjectCard = memo(function ProjectCard({ project, overview, onAction, canArchive, onTag }: ProjectCardProps) {
  const { id, name, description, is_archived: isArchived } = project
  const about = [name, description, `Created ${formatDate(project.created_at)}`, `Project #${id}${overview ? `, ${plural(overview.task_count, 'task')}` : ''}`, project.tags?.length && `Tags: ${project.tags.join(', ')}`]
  const items: ActionItem[] = []
  if (onAction) {
    if (overview?.can_manage) items.push({ icon: <Tags />, name: 'Edit tags', onClick: () => onAction('tags', project) })
    if (canArchive && !isArchived) items.push({ icon: <Archive />, name: 'Archive', onClick: () => onAction('archive', project) })
    if (canArchive && isArchived) {
      items.push({ icon: <ArchiveRestore />, name: 'Restore', onClick: () => onAction('restore', project) })
      items.push({ icon: <Trash2 />, name: 'Delete for good', isDanger: true, onClick: () => onAction('delete', project) })
    }
  }

  return (
    <li
      className={cn(CARD, 'group outline-2 outline-offset-2 outline-transparent transition-colors duration-150 hover:border-brand-500 has-[h2_a:focus-visible]:outline-brand-600')}
    >
      <div className={HEAD}>
        <ProjectShape id={id} isArchived={isArchived} className="size-14" />
        <div className={NAME}>
          <h2 className={cn('type-name', isArchived ? 'text-gray-600' : 'text-gray-900')}>
            {/* The link covers the card, so the whole card opens the project, and its title is the only one that shows. Only what can be pressed lies above it. Reached with the keyboard, it scrolls clear of the bars on top. */}
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId: String(id) }}
              title={about.filter(Boolean).join('\n')}
              aria-label={name}
              className="line-clamp-2 scroll-mt-10 [overflow-wrap:anywhere] after:absolute after:inset-0 after:z-[1] focus-visible:outline-none lg:scroll-mt-24"
            >
              {name}
            </Link>
          </h2>
          {isArchived && <StatusDot status="Archived" className="text-gray-600" />}
          {description && <p className="line-clamp-2 text-sm text-gray-600 [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {items.length > 0 && <ActionsMenu name={name} className={cn(ON_TOP, '-mr-2.5 -mt-2 shrink-0 scroll-mt-10 lg:scroll-mt-24')} items={items} />}
      </div>

      {overview === undefined ? <NumbersLoading /> : <Numbers project={project} overview={overview} onTag={onTag} />}
    </li>
  )
})

function ProjectTags({ tags, onTag }: { tags: string[]; onTag?: (tag: string) => void }) {
  if (tags.length === 0) return null
  const look = 'flex h-6 min-w-0 items-center rounded-xs border border-rule bg-white px-2 text-xs text-gray-700'
  const fitting = tagsThatFit(tags)
  const hidden = tags.slice(fitting)
  return (
    <ul aria-label="Tags" className="flex min-w-0 items-center gap-1.5">
      {tags.slice(0, fitting).map((tag) => (
        <li key={tag} className="flex min-w-0">
          {onTag ? (
            <button type="button" title={`Show projects with “${tag}”`} onClick={() => onTag(tag)} className={cn(look, ON_TOP, 'transition-colors hover:border-brand-500 hover:text-brand-700')}>
              <span className="truncate">{tag}</span>
            </button>
          ) : (
            <span title={tag} className={look}>
              <span className="truncate">{tag}</span>
            </span>
          )}
        </li>
      ))}
      {hidden.length > 0 && (
        // The title of the card names them all
        <li className="type-figure shrink-0 text-gray-600">
          <span aria-hidden="true">+{hidden.length}</span>
          <span className="sr-only">{hidden.join(', ')}</span>
        </li>
      )}
    </ul>
  )
}

/** More would make a very long card. All of them are in the configuration of the project. */
const MOST_LABELS = 40

function Numbers({ project: { name, tags = [], is_archived: isArchived }, overview, onTag }: { project: Project; overview: ProjectOverview | null; onTag?: (tag: string) => void }) {
  return (
    <div className={LOWER}>
      <div className={cn(MIDDLE, 'relative')}>
        {overview && <Labels name={name} labels={overview.labels} />}
        <div className="min-w-0 flex-1">
          <ProjectTags tags={tags} onTag={onTag} />
        </div>
        {overview && <People overview={overview} />}
      </div>
      <div className={FOOT}>
        {overview && overview.total_images > 0 ? (
          <ProgressLine done={overview.annotated_images} total={overview.total_images} className={cn('flex-1', isArchived && 'grayscale')} />
        ) : (
          <p className="min-w-0 truncate text-sm text-gray-600">{overview ? 'No images yet' : 'Progress not known'}</p>
        )}
        {/* A press on it reaches the link that covers the card */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'min-w-22 shrink-0 group-hover:bg-brand-50')}>
          Open
        </span>
      </div>
    </div>
  )
}

/** How many labels there are. A press shows them above the card, which keeps its height. */
function Labels({ name, labels }: { name: string; labels: ProjectOverview['labels'] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const listId = useId()
  if (labels.length === 0) return <span className="shrink-0 text-sm text-gray-600">No labels yet</span>
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={anchor !== null}
        aria-controls={listId}
        aria-label={`${plural(labels.length, 'label')} of ${name}`}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn(ON_TOP, '-ml-2 flex h-7 shrink-0 items-center gap-1 rounded-xs px-2 text-sm text-gray-700 transition-colors hover:bg-band hover:text-gray-900', anchor && 'bg-band text-gray-900')}
      >
        {plural(labels.length, 'label')}
        <ChevronDown className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', anchor && 'rotate-180')} />
      </button>
      {anchor && <LabelList id={listId} name={name} labels={labels} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

/** The highest it gets, for the choice between below and above. */
const LIST_HEIGHT = 208

function LabelList({ id, name, labels, anchor, onClose }: { id: string; name: string; labels: ProjectOverview['labels']; anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [isAbove] = useState(() => {
    const { top, bottom } = anchor.getBoundingClientRect()
    return bottom + LIST_HEIGHT > innerHeight && top > LIST_HEIGHT
  })
  return (
    <div ref={element} id={id} className={cn('absolute -inset-x-3 z-10 max-h-[200px] overflow-y-auto overscroll-contain rounded-xs border border-rule bg-white p-3 shadow-xl', isAbove ? 'bottom-full mb-1' : 'top-full mt-1')}>
      <ul aria-label={`Labels of ${name}`} className="flex flex-wrap gap-1.5">
        {labels.slice(0, MOST_LABELS).map(({ id: labelId, name: label, color }) => (
          <li key={labelId} className="flex max-w-full">
            <SoftTag name={label} color={color} className="h-6 text-xs" />
          </li>
        ))}
        {labels.length > MOST_LABELS && <li className="text-xs leading-6 text-gray-600">{labels.length - MOST_LABELS} more</li>}
      </ul>
    </div>
  )
}

/** The first people, and how many more there are. */
function People({ overview: { members, member_count: count } }: { overview: ProjectOverview }) {
  if (members.length === 0) return null
  // A number in the place of one person says nothing more than the person would
  const shown = members.slice(0, count > 3 ? 2 : 3)
  return (
    <ul aria-label="People" className="flex shrink-0 items-center gap-1">
      {shown.map(({ id, name }) => (
        <li key={id} className="flex">
          <Avatar name={name} isNamed />
        </li>
      ))}
      {count > shown.length && (
        <li className="type-figure ml-0.5 text-gray-600">
          +{(count - shown.length).toLocaleString()}
          <span className="sr-only"> more</span>
        </li>
      )}
    </ul>
  )
}

function NumbersLoading() {
  return (
    <div aria-hidden="true" className={LOWER}>
      <div className={cn(MIDDLE, 'justify-between')}>
        <span className="skeleton h-3.5 w-16" />
        <span className="skeleton h-6 w-20" />
      </div>
      <div className={FOOT}>
        <span className="skeleton h-3.5 w-1/2" />
        <span className="skeleton h-9 w-22" />
      </div>
    </div>
  )
}

/** The place of a card while the list loads. */
export function ProjectCardLoading() {
  return (
    <div className={CARD}>
      <div className={HEAD}>
        <div className="skeleton size-14" />
        <div className={cn(NAME, 'gap-2')}>
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton h-3 w-2/3" />
        </div>
      </div>
      <NumbersLoading />
    </div>
  )
}
