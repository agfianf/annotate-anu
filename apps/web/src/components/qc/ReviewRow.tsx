import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { memo, useRef } from 'react'
import { RowName } from '@/components/project-config/ListParts'
import { RowMenu } from '@/components/project-config/RowMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { useIsNear } from '@/components/project-config/useIsNear'
import { buttonVariants } from '@/components/ui/button-variants'
import { Trash2, UploadCloud } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { plural } from '@/lib/format'
import type { QCSession } from '@/lib/qc-client'
import type { ReviewProgress } from '@/lib/review-list'
import { reviewPicturesQuery } from '@/lib/review-queries'
import { cn } from '@/lib/utils'
import { reviewSearch } from './links'
import { VerdictBar } from './verdicts'
import { stepOf, whereOf } from './where'

const PICTURES = 3

interface ReviewRowProps {
  review: QCSession
  project: string | undefined
  progress: ReviewProgress
  /** The reviews to ask for pictures in the same request, this one among them. Null when the server has no pictures. */
  batch: string[] | null
  isChosen: boolean
  mayOnlyLook: boolean
  canManage: boolean
  onChoose: (reviewId: string) => void
  onPublish: (review: QCSession) => void
  onDelete: (review: QCSession) => void
}

export const ReviewRow = memo(function ReviewRow({ review, project, progress, batch, isChosen, mayOnlyLook, canManage, onChoose, onPublish, onDelete }: ReviewRowProps) {
  const { judged, total, left, isFinished } = progress
  const where = whereOf(review, project)
  const step = stepOf(progress, mayOnlyLook)
  return (
    <li
      onClick={(event) => onRowClicked(event, () => onChoose(review.id))}
      className={cn(
        rowClass(isChosen),
        'relative flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3 [contain-intrinsic-size:auto_84px]',
        '@min-[760px]:grid @min-[760px]:h-[84px] @min-[760px]:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.25fr)_108px_32px] @min-[760px]:py-0'
      )}
    >
      {batch ? <Pictures reviewId={review.id} batch={batch} /> : <span className="hidden @min-[760px]:block" />}
      <div className="min-w-0 flex-1 basis-40 @max-[760px]:pr-9">
        <RowName id={review.id} isChosen={isChosen} title={review.name} className="text-sm font-semibold leading-5 text-gray-900">
          <span className="truncate">{review.name}</span>
        </RowName>
        <p className="truncate text-xs text-gray-600" title={where}>
          {where}
        </p>
      </div>
      {/* On a narrow list what is left gets a line of its own, clear of the menu. */}
      <span aria-hidden="true" className="-mt-2.5 basis-full @min-[760px]:hidden" />
      <div className="min-w-0 text-xs tabular-nums @max-[760px]:flex-1 @max-[760px]:basis-44">
        {total === 0 ? (
          <span className="text-gray-600">No annotated images yet</span>
        ) : (
          <>
            <p className="mb-1.5 flex justify-between gap-2">
              <span className="truncate text-gray-600">{total === null ? `${plural(judged, 'crop')} judged` : `${judged.toLocaleString()} of ${total.toLocaleString()} judged`}</span>
              <span className="shrink-0 font-semibold text-gray-900">{isFinished ? 'All done' : left !== null && `${left.toLocaleString()} left`}</span>
            </p>
            <VerdictBar stats={review.stats} total={total} />
          </>
        )}
      </div>
      <span className="flex justify-end">
        <Link
          to="/dashboard/qc"
          search={reviewSearch(review.id, isFinished ? { show: 'needs' } : {})}
          aria-label={`${step}: ${review.name}`}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-[30px] rounded-md px-2.5 text-[13px]')}
        >
          {step}
        </Link>
      </span>
      <span className="@max-[760px]:absolute @max-[760px]:right-2 @max-[760px]:top-3">
        <RowMenu
          label={`More for ${review.name}`}
          items={
            canManage
              ? [
                  { name: 'Publish the verdicts', icon: <UploadCloud />, onClick: () => onPublish(review) },
                  { name: 'Delete review', icon: <Trash2 />, onClick: () => onDelete(review), isDanger: true },
                ]
              : []
          }
        />
      </span>
    </li>
  )
})

/** The next pictures to judge, asked for when the row comes near the window. */
function Pictures({ reviewId, batch }: { reviewId: string; batch: string[] }) {
  const strip = useRef<HTMLSpanElement>(null)
  const isNear = useIsNear(strip)
  const { data } = useQuery({ ...reviewPicturesQuery(batch), enabled: isNear })
  const pictures = data?.[reviewId] ?? []
  return (
    <span ref={strip} aria-hidden="true" className="flex shrink-0 gap-[3px]">
      {Array.from({ length: PICTURES }, (_, index) => (
        <Preview
          key={index}
          size="1x"
          strokeWidth={1}
          picture={!isNear ? null : data ? (pictures[index] ?? null) : undefined}
          className={cn('h-14 w-[72px] rounded ring-1 ring-gray-200 nth-[n+2]:@max-[560px]:hidden nth-[n+3]:@max-[960px]:hidden', data && !pictures[index] && 'invisible')}
        />
      ))}
    </span>
  )
}
