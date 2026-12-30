import { Link } from '@tanstack/react-router'
import { memo, useId, useRef, useState } from 'react'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'
import { Avatar } from '@/components/ui/Avatar'
import { buttonVariants } from '@/components/ui/button-variants'
import { Archive, ArchiveRestore, ChevronDown, Tags, Trash2 } from '@/components/ui/icons'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { usePopover } from '@/hooks/usePopover'
import type { Project } from '@/lib/api-client'
import { formatDate, plural } from '@/lib/format'
import type { ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ProjectShape } from './ProjectShape'
import { tagsThatFit } from './projectList'

export type ProjectAction = 'tags' | 'archive' | 'restore' | 'delete'

/** Four cards a row at 1440 px, one on a phone. */
export const PROJECT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4'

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

/** Every card has the same three parts of the same height, whatever a project has or lacks, so that a list stays even. What needs more room opens above the card. */
const CARD = 'relative flex flex-col rounded-xl border border-gray-200 bg-white p-[18px]'
const HEAD = 'flex h-[62px] items-center gap-3.5'
const MIDDLE = 'mt-3 flex h-7 items-center gap-2'
/** Above the link that covers the card. */
const ON_TOP = 'relative z-[2]'

export const ProjectCard = memo(function ProjectCard({ project, overview, onAction, canArchive, onTag }: ProjectCardProps) {
  const { id, name, description, is_archived: isArchived } = project
  const created = `Created ${formatDate(project.created_at)}`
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
      className={cn(
        CARD,
        'group outline-2 outline-offset-2 outline-transparent transition-[border-color,box-shadow] duration-150 hover:border-brand-400 hover:shadow-md has-[h2_a:focus-visible]:outline-brand-600 motion-reduce:transition-none',
        isArchived && 'bg-gray-50'
      )}
    >
      <div className={HEAD}>
        <ProjectShape id={id} isArchived={isArchived} className="size-14" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-5 text-gray-900">
            {/* The link covers the card, so the whole card opens the project, and its title is the only one that shows. Only what can be pressed lies above it. Reached with the keyboard, it scrolls clear of the bars on top. */}
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId: String(id) }}
              title={[name, description, created, project.tags?.length && `Tags: ${project.tags.join(', ')}`].filter(Boolean).join('\n')}
              aria-label={name}
              className="line-clamp-2 scroll-mt-20 [overflow-wrap:anywhere] after:absolute after:inset-0 after:z-[1] focus-visible:outline-none lg:scroll-mt-40"
            >
              {name}
            </Link>
          </h2>
          <p className="mt-0.5 flex items-center gap-2 text-[13px] leading-5 text-gray-600">
            {isArchived && <span className="shrink-0 rounded bg-gray-200 px-1.5 text-xs leading-5 text-gray-800">Archived</span>}
            <span className="truncate">{description || created}</span>
          </p>
        </div>
        {items.length > 0 && <ActionsMenu name={name} className={cn(ON_TOP, '-mr-2 size-8 shrink-0 self-start scroll-mt-36 lg:scroll-mt-40')} items={items} />}
      </div>

      {overview === undefined ? <NumbersLoading /> : <Numbers project={project} overview={overview} onTag={onTag} />}
    </li>
  )
})

function ProjectTags({ tags, onTag }: { tags: string[]; onTag?: (tag: string) => void }) {
  if (tags.length === 0) return null
  const look = 'flex h-6 min-w-0 items-center rounded-full border border-gray-300 px-2 text-xs text-gray-700'
  const fitting = tagsThatFit(tags)
  const hidden = tags.slice(fitting)
  return (
    <ul aria-label="Tags" className="flex min-w-0 items-center gap-1.5">
      {tags.slice(0, fitting).map((tag) => (
        <li key={tag} className="flex min-w-0">
          {onTag ? (
            <button type="button" title={`Show projects with “${tag}”`} onClick={() => onTag(tag)} className={cn(look, ON_TOP, 'transition-colors hover:border-brand-400 hover:text-brand-700')}>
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
        <li className="shrink-0 text-xs text-gray-600">
          <span aria-hidden="true">+{hidden.length}</span>
          <span className="sr-only">{hidden.join(', ')}</span>
        </li>
      )}
    </ul>
  )
}

/** More would make a very long card. All of them are in the configuration of the project. */
const MOST_LABELS = 40

function Numbers({ project: { id, name, tags = [], created_at }, overview, onTag }: { project: Project; overview: ProjectOverview | null; onTag?: (tag: string) => void }) {
  const done = overview?.annotated_images ?? 0
  const total = overview?.total_images ?? 0
  return (
    <>
      <div className={cn(MIDDLE, 'relative')}>
        {overview && <Labels name={name} labels={overview.labels} />}
        <div className="min-w-0 flex-1">
          <ProjectTags tags={tags} onTag={onTag} />
        </div>
        {overview && <People overview={overview} />}
      </div>
      <div className="mt-3 flex h-[5px] items-center">{total > 0 ? <ProgressBar done={done} total={total} className="w-full" /> : <span className="h-px w-full bg-gray-200" />}</div>
      <div className="mt-3 flex h-9 items-center justify-between gap-3 text-[13px] leading-[18px] tabular-nums text-gray-600">
        <p className="min-w-0">
          <span className="block truncate text-gray-900">
            {!overview ? `Project #${id}` : total > 0 ? `${done.toLocaleString()} of ${plural(total, 'image')} done` : 'No images yet'}
          </span>
          <span className="block truncate text-xs leading-[18px]">{overview ? `#${id}, ${plural(overview.task_count, 'task')}` : `Created ${formatDate(created_at)}`}</span>
        </p>
        {/* A press on it reaches the link that covers the card */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'px-4 group-hover:bg-brand-50')}>
          Open
        </span>
      </div>
    </>
  )
}

/** How many labels there are. A press shows them above the card, which keeps its height. */
function Labels({ name, labels }: { name: string; labels: ProjectOverview['labels'] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const listId = useId()
  if (labels.length === 0) return <span className="shrink-0 text-[13px] text-gray-600">No labels yet</span>
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={anchor !== null}
        aria-controls={listId}
        aria-label={`${plural(labels.length, 'label')} of ${name}`}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn(ON_TOP, '-ml-2 flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-medium tabular-nums text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900', anchor && 'bg-gray-100 text-gray-900')}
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
    <div ref={element} id={id} className={cn('absolute -inset-x-1.5 z-10 max-h-[200px] overflow-y-auto overscroll-contain rounded-lg border border-gray-200 bg-white p-3 shadow-xl', isAbove ? 'bottom-full mb-1' : 'top-full mt-1')}>
      <ul aria-label={`Labels of ${name}`} className="flex flex-wrap gap-1.5">
        {labels.slice(0, MOST_LABELS).map(({ id: labelId, name: label, color }) => (
          <li key={labelId} className="flex max-w-full">
            <SoftTag name={label} color={color} />
          </li>
        ))}
        {labels.length > MOST_LABELS && <li className="text-xs leading-5 text-gray-600">{labels.length - MOST_LABELS} more</li>}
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
    <ul aria-label="People" className="flex shrink-0 gap-0.5">
      {shown.map(({ id, name }) => (
        <li key={id} className="flex">
          <Avatar name={name} isNamed className="size-6 text-[10px]" />
        </li>
      ))}
      {count > shown.length && (
        <li className="flex h-6 min-w-6 items-center justify-center rounded-full bg-gray-100 px-1 text-[10px] font-semibold tabular-nums text-gray-700">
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
      <div className={cn(MIDDLE, 'justify-between')}>
        <span className="skeleton h-3.5 w-16" />
        <span className="skeleton h-6 w-14 rounded-full" />
      </div>
      <div className="skeleton mt-3 h-[5px]" />
      <div className="mt-3 flex h-9 items-center justify-between">
        <span className="skeleton h-3.5 w-36" />
        <span className="skeleton h-9 w-[70px] rounded-lg" />
      </div>
    </div>
  )
}

/** The place of a card while the list loads. */
export function ProjectCardLoading() {
  return (
    <div className={CARD}>
      <div className={HEAD}>
        <div className="skeleton size-14 rounded-xl" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton h-3 w-2/3" />
        </div>
      </div>
      <NumbersLoading />
    </div>
  )
}
