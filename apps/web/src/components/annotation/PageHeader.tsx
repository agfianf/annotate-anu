import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { CrystalLogo } from '@/components/crystal/CrystalLogo'
import { Button } from '@/components/ui/button'
import { ArrowLeft, BookOpen, Check, Clock, Download, RotateCcw, Tags, Trash2, Upload } from '@/components/ui/icons'
import { StatusDot } from '@/components/ui/StatusDot'
import { ProjectPath } from '@/components/projects/ProjectPath'
import { daysLeftOf, madeBy } from '@/lib/annotate-set'
import type { SetInfo as KeptSet } from '@/lib/api-client'
import { plural } from '@/lib/plural'
import { statusLabel } from '@/lib/status'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'

interface JobInfo {
  id: string
  /** Undefined until they are loaded, and null for a project that could not be. */
  project: { id: number; name: string } | null | undefined
  taskId: string
  taskName: string | undefined
  status: string | undefined
  /** Project whose README says how to work, if it has one. */
  readme: number | null
  onBack: () => void
  /** Opened from a quality review, where the arrow leads back to. */
  isFromReview: boolean
  /** Hands the job in. Undefined, like the next two, when it is not the time for it or not up to this person. */
  onFinish?: () => void
  onAccept?: () => void
  onReturn?: () => void
  isBusy: boolean
}

interface SetInfo {
  /** As for a job. */
  project: { id: number; name: string } | null | undefined
  readme: number | null
  /** Where its images are from. Null until it is loaded, or when the set is gone. */
  name: string | null
  images: number
  jobs: number
  /** Which images are not in it, and why. */
  leftOut: string | null
  /** To say who made it and how long it is kept. Null with the name. */
  kept: Pick<KeptSet, 'kept_until' | 'is_mine' | 'made_by'> | null
  isArchived: boolean
  onBack: () => void
  /** Undefined as long as there is nothing to finish. */
  onFinish?: () => void
}

interface PageHeaderProps {
  /** Undefined, like `set`, for images that are kept in this browser. */
  job?: JobInfo
  /** Images of several jobs, instead of one job. */
  set?: SetInfo
  /** Save state. */
  children?: ReactNode
  /** Why there is nothing to export, import or delete yet. */
  exportBlocked?: string
  importBlocked?: string
  isLoading: boolean
  onExport: () => void
  onImport?: () => void
  /** Undefined when nothing may be deleted. */
  onDelete?: () => void
  onManageLabels?: () => void
}

/** An icon alone where there is no room for the word. */
const Action = ({ icon, name, title, blocked, isPrimary, onClick }: { icon: ReactNode; name: string; title: string; blocked?: string; isPrimary?: boolean; onClick: () => void }) => (
  <Button size="sm" variant={isPrimary ? 'default' : 'outline'} disabled={!!blocked} title={blocked ?? title} aria-label={name} onClick={onClick} className="max-lg:w-9 max-lg:px-0 disabled:pointer-events-auto disabled:cursor-not-allowed">
    {icon}
    <span className="max-lg:hidden">{name}</span>
  </Button>
)

const BackButton = ({ title, name = title, onClick }: { title: string; name?: string; onClick: () => void }) => (
  <button
    type="button" onClick={onClick} title={title} aria-label={name}
    className="grid size-9 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-band hover:text-gray-900"
  >
    <ArrowLeft className="size-5" />
  </button>
)

const ReadmeLink = ({ projectId }: { projectId: number }) => (
  <Link
    to="/dashboard/projects/$projectId" params={{ projectId: String(projectId) }} search={{ tab: 'readme' }} target="_blank" title="How to work in this project (opens in a new tab)" aria-label="README of the project"
    className="flex h-9 shrink-0 items-center gap-1.5 rounded-xs px-2 text-sm font-medium text-gray-600 transition-colors hover:bg-band hover:text-gray-900"
  >
    <BookOpen className="size-4" />
    <span className="max-xl:hidden">README</span>
  </Link>
)

/** The way here, as on the pages before this one: the project in its box, the task, the job. */
const JobTitle = ({ id, project, taskId, taskName, status, readme, onBack, isFromReview }: JobInfo) => (
  <>
    <BackButton onClick={onBack} title={isFromReview ? 'Back to the review' : 'Back to the job list'} name={isFromReview ? 'Back to the review' : `Back to the jobs of ${taskName ?? 'the task'}`} />
    <div className="min-w-0 lg:flex lg:items-center lg:gap-2">
      {project !== null ? <ProjectPath project={project} section={{ taskId, name: taskName ?? 'Task' }} /> : taskName && <span className="block truncate text-xs font-medium text-gray-600 lg:text-sm" title={taskName}>{taskName}</span>}
      <span className="flex shrink-0 items-center gap-3">
        <h1 className="type-finding shrink-0 whitespace-nowrap text-gray-900">Job {id}</h1>
        {/* On a phone there is room for the dot only */}
        {status && <span title={statusLabel(status)} className="flex max-sm:w-2 max-sm:overflow-hidden"><StatusDot status={status} className="shrink-0" /></span>}
      </span>
    </div>
    {readme !== null && <ReadmeLink projectId={readme} />}
  </>
)

/** A set belongs to Explore, and has its images from any tasks and jobs. */
const SetTitle = ({ project, readme, name, images, jobs, leftOut, kept, isArchived, onBack }: SetInfo) => (
  <>
    <BackButton onClick={onBack} title="Back to Explore" />
    <div className="min-w-0 lg:flex lg:items-center lg:gap-2">
      {project !== null && <ProjectPath project={project} section={{ tab: 'explore', name: 'Explore' }} />}
      <span className="flex min-w-0 items-baseline gap-3">
        <h1 className="type-finding shrink-0 whitespace-nowrap text-gray-900">Temporary set</h1>
        {kept && (
          <span
            tabIndex={0} className="flex shrink-0 cursor-help items-center gap-1 self-center rounded-xs border border-dashed border-brand-600 px-1.5 py-0.5 text-xs font-medium text-brand-700 max-sm:hidden"
            title={`Made by ${madeBy(kept)}, for everybody in this project. ${isArchived || !kept.kept_until ? 'The list was finished or put away, and stays in the archive until somebody deletes it in Explore.' : `The list goes to the archive when nobody opens it for 14 days, which is ${new Date(kept.kept_until).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })} at the earliest.`} What you change is saved in the jobs and stays.`}
          >
            <Clock className="size-3.5" />
            {isArchived || !kept.kept_until ? 'Archived' : `${plural(daysLeftOf(kept.kept_until), 'day')} left`}
          </span>
        )}
        {name !== null && <span className="truncate text-sm text-gray-700" title={name}>{name}</span>}
        {images > 0 && (
          <span className="shrink-0 whitespace-nowrap text-sm text-gray-600 max-md:hidden">
            {plural(images, 'image')} from {plural(jobs, 'job')}
            {leftOut && <span tabIndex={0} title={leftOut} aria-label={leftOut} className="ml-2 cursor-help rounded-xs text-amber-800 underline decoration-dotted underline-offset-4">Some left out</span>}
          </span>
        )}
      </span>
    </div>
    {readme !== null && <ReadmeLink projectId={readme} />}
  </>
)

/** As high as the bar of the other pages, with the crystal in the same corner. */
export function PageHeader({ job, set, children, exportBlocked, importBlocked, isLoading, onExport, onImport, onDelete, onManageLabels }: PageHeaderProps) {
  const rare: ActionItem[] = []
  if (job) rare.push({ icon: <Download />, name: 'Export', blocked: exportBlocked, onClick: onExport })
  if (onDelete && !isLoading) rare.push({ icon: <Trash2 />, name: job ? 'Delete all annotations of this job' : 'Delete annotations, labels or images', isDanger: true, onClick: onDelete })
  return (
    <header className="flex min-h-[69px] shrink-0 items-center border-b border-rule bg-white">
      {(job || set) && (
        <Link to="/" aria-label="AnnotateANU, to the front page" title="AnnotateANU" className="grid w-[72px] shrink-0 place-items-center self-stretch border-r border-rule focus-visible:-outline-offset-2 max-lg:hidden">
          <CrystalLogo size={40} />
        </Link>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-x-3 px-4 py-2 max-sm:gap-x-1 max-sm:px-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {job ? <JobTitle {...job} /> : set ? <SetTitle {...set} /> : (
            <Link to="/" className="flex items-center gap-2 rounded-xs" title="Return to home" aria-label="AnnotateANU - Return to home">
              <CrystalLogo size={40} />
              <span className="type-finding text-gray-900 max-lg:hidden">AnnotateANU</span>
            </Link>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 max-sm:gap-1">
          {children}
          {!job && !set && <Action icon={<Download />} name="Export" title="Export annotations to COCO JSON or YOLO format" blocked={exportBlocked} isPrimary onClick={onExport} />}
          {onImport && <Action icon={<Upload />} name="Import" title="Import YOLO label files for the images in this project" blocked={importBlocked} onClick={onImport} />}
          {onManageLabels && <Action icon={<Tags />} name="Manage Labels" title="Create, edit, and delete labels" onClick={onManageLabels} />}
          {job?.onFinish && (
            <Button size="sm" onClick={job.onFinish} isLoading={job.isBusy} title="Save everything and hand the job in for review" aria-label="Mark as done">
              {!job.isBusy && <Check />}
              <span className="max-sm:hidden">Mark as done</span>
              <span className="sm:hidden">Done</span>
            </Button>
          )}
          {set?.onFinish && (
            <Button size="sm" onClick={set.onFinish} title="Say that this set is done. You are asked before anything happens" aria-label="Finish set">
              <Check />
              <span className="max-sm:hidden">Finish set</span>
              <span className="sm:hidden">Finish</span>
            </Button>
          )}
          {job?.onReturn && (
            <Button size="sm" variant="outline" onClick={job.onReturn} disabled={job.isBusy} title="Send the job back to its annotator with a note" aria-label="Return">
              <RotateCcw className="sm:hidden" />
              <span className="max-sm:hidden">Return</span>
            </Button>
          )}
          {job?.onAccept && (
            <Button size="sm" onClick={job.onAccept} isLoading={job.isBusy} title="Approve the job" aria-label="Accept">
              {!job.isBusy && <Check />}
              <span className="max-sm:hidden">Accept</span>
            </Button>
          )}
          <ActionsMenu label="More actions" title="More actions" items={rare} />
        </div>
      </div>
    </header>
  )
}
