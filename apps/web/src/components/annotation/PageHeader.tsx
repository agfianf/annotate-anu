import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { ArrowLeft, BookOpen, Check, Download, RotateCcw, Tags, Trash2, Upload } from '@/components/ui/icons'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { plural } from '@/lib/plural'
import { MoreMenu } from './MoreMenu'

interface JobInfo {
  id: string
  /** Undefined until it is loaded. */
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

interface PageHeaderProps {
  /** Undefined for images that are kept in this browser. */
  job?: JobInfo
  imageNumber: number
  imageCount: number
  annotationCount: number
  /** Save state and model choice. */
  children: ReactNode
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

const Logo = ({ className = '' }: { className?: string }) => <img src="/logo.png" alt="" className={`h-10 w-10 shrink-0 ${className}`} />

const JobTitle = ({ id, taskName, status, readme, onBack, isFromReview }: JobInfo) => (
  <>
    {/* On a phone the status is above the number, where the name of the task would be */}
    <div className="min-w-0 flex items-center gap-1 max-sm:flex-col-reverse max-sm:items-start max-sm:gap-0">
      <button onClick={onBack} title={isFromReview ? 'Back to the review' : 'Back to the job list'} aria-label={isFromReview ? 'Back to the review' : `Back to the jobs of ${taskName ?? 'the task'}`} className="group min-w-0 flex items-center gap-2 rounded-lg py-0.5 pr-2 text-left hover:bg-gray-900/5 transition-colors">
        <ArrowLeft className="w-5 h-5 ml-1 shrink-0 text-gray-600 group-hover:text-gray-900" />
        <Logo className="max-sm:hidden" />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-xs text-gray-600 max-sm:hidden">{taskName ?? '\u00a0'}</span>
          <span className="block truncate font-semibold text-gray-900">Job #{id}</span>
        </span>
      </button>
      {status && <StatusBadge status={status} className="shrink-0 max-sm:ml-7" />}
    </div>
    {readme !== null && (
      <Link
        to="/dashboard/projects/$projectId" params={{ projectId: String(readme) }} search={{ tab: 'readme' }} target="_blank" title="How to work in this project (opens in a new tab)" aria-label="README of the project"
        className="shrink-0 h-9 px-2 flex items-center gap-1.5 rounded-lg text-sm font-medium text-emerald-800 hover:bg-emerald-50 transition-colors"
      >
        <BookOpen className="w-4 h-4" />
        <span className="max-xl:hidden">README</span>
      </Link>
    )}
  </>
)

export function PageHeader({ job, imageNumber, imageCount, annotationCount, children, exportBlocked, importBlocked, isLoading, onExport, onImport, onDelete, onManageLabels }: PageHeaderProps) {
  return (
    <header className="shrink-0 bg-white border-b border-gray-200 px-4 max-sm:px-2 py-3 flex max-lg:flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex-1 min-w-0 flex items-center gap-1">
        {job ? <JobTitle {...job} /> : (
          <Link to="/" className="flex items-center gap-2 hover:opacity-90 transition-opacity" title="Return to home" aria-label="AnnotateANU - Return to home">
            <Logo />
            <span className="text-xl font-bold text-emerald-700 max-lg:hidden">AnnotateANU</span>
          </Link>
        )}
      </div>
      {/* In a row of its own on a narrow window */}
      <div className="min-w-0 flex items-center gap-3 max-lg:order-last max-lg:w-full max-lg:justify-end">
        {imageCount > 0 && <span className="text-gray-600 text-sm tabular-nums whitespace-nowrap max-xl:hidden max-lg:block max-lg:mr-auto max-md:hidden">Image {imageNumber} of {imageCount} • {plural(annotationCount, 'annotation')}</span>}
        {children}
      </div>
      <div className="shrink-0 flex items-center gap-2">
        <Action icon={<Download />} name="Export" title="Export annotations to COCO JSON or YOLO format" blocked={exportBlocked} isPrimary={!job} onClick={onExport} />
        {onImport && <Action icon={<Upload />} name="Import" title="Import YOLO label files for the images in this project" blocked={importBlocked} onClick={onImport} />}
        {onManageLabels && <Action icon={<Tags />} name="Manage Labels" title="Create, edit, and delete labels" onClick={onManageLabels} />}
        {job?.onFinish && (
          <Button size="sm" onClick={job.onFinish} isLoading={job.isBusy} title="Save everything and hand the job in for review" aria-label="Mark as done">
            {!job.isBusy && <Check />}
            <span className="max-sm:hidden">Mark as done</span>
            <span className="sm:hidden">Done</span>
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
        {onDelete && !isLoading && (!job || imageCount > 0) && <MoreMenu items={[{ icon: <Trash2 />, name: job ? 'Delete all annotations of this job' : 'Delete annotations, labels or images', isDanger: true, onClick: onDelete }]} />}
      </div>
    </header>
  )
}
