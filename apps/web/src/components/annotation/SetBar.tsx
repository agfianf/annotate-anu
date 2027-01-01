import { Link } from '@tanstack/react-router'
import Toggle from '@/components/Toggle'
import { CheckCircle2, Lock, Target } from '@/components/ui/icons'
import type { SetWork } from '@/hooks/useSetWork'
import type { ImageData } from '@/types/annotations'

const matchWords = (asked: number, left: number) => (left === asked ? `${asked.toLocaleString()} ${asked === 1 ? 'match' : 'matches'}` : left === 0 ? `None of ${asked.toLocaleString()} left` : `${left.toLocaleString()} of ${asked.toLocaleString()} left`)

/** In a set, below the bar of the image: the job it is in and why it is here. Always one line high, so that the image stays in its place while going through the set. */
export function SetBar({ image, work: { name, job, why, asked, left, showMatches, zooms, setZooms } }: { image: ImageData; work: SetWork }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-4 border-b border-rule bg-white px-4 text-xs text-gray-700 max-md:gap-2 max-md:px-2">
      {job && (
        <Link
          to="/annotation" search={{ jobId: String(job.id), imageId: image.id }} title={`Open job ${job.id} at this image`}
          className="flex min-w-0 shrink items-center gap-1 rounded-xs font-medium text-brand-700 hover:text-brand-900"
        >
          <span className="truncate">{job.task_name}</span>
          <span className="shrink-0">· Job {job.id}</span>
        </Link>
      )}
      {job && (!job.can_edit || job.status === 'approved') && (
        <span
          className="flex shrink-0 items-center gap-1 font-medium" title={!job.can_edit ? (job.status === 'approved' ? 'This job is approved, so you can look at it but not change it. A maintainer can return it.' : 'You can look at this project but not change its annotations.') : 'What you change here changes accepted work.'}
        >
          {job.can_edit ? <CheckCircle2 className="size-3.5 text-success-700" /> : <Lock className="size-3.5 text-gray-600" />}
          {job.status === 'approved' ? 'Approved' : 'Read only'}
        </span>
      )}
      {asked > 0 && (
        <button
          type="button" disabled={left === 0}
          onClick={event => {
            showMatches()
            // After the mouse, the arrow keys belong to the canvas again. Somebody who came with the Tab key stays here
            if (event.detail > 0) event.currentTarget.blur()
          }}
          title={left === 0 ? why : `${why}. Select and zoom to ${left === 1 ? 'it' : 'them'}`}
          className="ml-auto flex min-w-0 items-center gap-1.5 rounded-xs text-gray-900 enabled:hover:text-brand-700 disabled:text-gray-600">
          <Target className="size-3.5 shrink-0 text-brand-600" />
          <span role="status" className="shrink-0 font-medium tabular-nums">{matchWords(asked, left)}</span>
          {/* The header has it already when it is all that the set is about */}
          {why && why !== name && <span className="truncate max-md:hidden">{why}</span>}
        </button>
      )}
      <label htmlFor="zoom-to-matches" className={`flex shrink-0 cursor-pointer items-center gap-2 max-sm:hidden ${asked > 0 ? '' : 'ml-auto'}`}>
        Zoom to matches
        <Toggle id="zoom-to-matches" size="sm" aria-label="Zoom to matches" checked={zooms} onChange={setZooms} />
      </label>
    </div>
  )
}
