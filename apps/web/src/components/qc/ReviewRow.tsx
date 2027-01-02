import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { memo, useRef } from 'react'
import { RowName } from '@/components/project-config/ListParts'
import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { useIsNear } from '@/components/project-config/useIsNear'
import { buttonVariants } from '@/components/ui/button-variants'
import { Trash2, UploadCloud } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { useAuth } from '@/contexts/AuthContext'
import { plural } from '@/lib/format'
import type { QCSession } from '@/lib/qc-client'
import { membersQuery } from '@/lib/queries'
import { leftText, type ReviewProgress } from '@/lib/review-list'
import { reviewPicturesQuery } from '@/lib/review-queries'
import { cn } from '@/lib/utils'
import { reviewSearch } from './links'
import { VerdictBar } from './verdicts'
import { stepOf, whereOf } from './where'

/** The columns of the list, for its rows and for their names above it. */
export const REVIEW_COLUMNS = '@min-[760px]:grid @min-[760px]:grid-cols-[96px_minmax(0,1fr)_130px_100px_100px_32px] @min-[900px]:grid-cols-[96px_minmax(0,1fr)_200px_160px_100px_32px] @min-[1100px]:grid-cols-[96px_minmax(0,1fr)_260px_220px_100px_32px]'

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
  const row = useRef<HTMLLIElement>(null)
  const isNear = useIsNear(row)
  const { judged, total, left, isFinished } = progress
  const maker = useMaker(review, isNear)
  const where = [whereOf(review, project), maker && `by ${maker}`].filter(Boolean).join(', ')
  const step = stepOf(progress, mayOnlyLook)
  // Only what the numbers do not say: somebody else has to judge these too.
  const wanted = left === 0 && !isFinished && total !== 0 ? leftText(progress) : ''
  return (
    <li
      ref={row}
      onClick={(event) => onRowClicked(event, () => onChoose(review.id))}
      className={cn(rowClass(isChosen), 'relative flex flex-wrap items-center gap-x-4 gap-y-3 py-3 [contain-intrinsic-size:auto_88px] @min-[760px]:h-[88px] @min-[760px]:gap-x-6 @min-[760px]:py-0', REVIEW_COLUMNS)}
    >
      <Picture reviewId={review.id} batch={batch} isNear={isNear} />
      {/* On a narrow list it fills the line next to the picture, so that how far the review is comes below it. */}
      <div className="min-w-0 flex-1 basis-[calc(100%-7rem)] @max-[760px]:pr-9">
        <RowName id={review.id} isChosen={isChosen} title={review.name} className="type-name text-gray-900">
          <span className="truncate">{review.name}</span>
        </RowName>
        <p className="truncate text-xs text-gray-600" title={where}>
          {where}
        </p>
      </div>
      <div className="min-w-0 @max-[760px]:flex-1 @max-[760px]:basis-44">
        {total === 0 ? (
          <span className="text-xs text-gray-600">No annotated images yet</span>
        ) : total === null ? (
          <span className="type-figure text-gray-900">{plural(judged, 'crop')}</span>
        ) : (
          <ProgressLine done={judged} total={total} text={wanted ? `${judged.toLocaleString()} / ${total.toLocaleString()}, ${wanted}` : undefined} />
        )}
      </div>
      <span className={cn('min-w-0 @max-[760px]:order-last @max-[760px]:basis-full', judged === 0 && '@max-[760px]:hidden')}>{judged > 0 && <VerdictBar stats={review.stats} total={judged} />}</span>
      <span className="flex justify-end">
        <Link
          to="/dashboard/qc"
          search={reviewSearch(review.id, isFinished ? { show: 'needs' } : {})}
          aria-label={`${step}: ${review.name}`}
          className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'min-w-22')}
        >
          {step}
        </Link>
      </span>
      <span className="@max-[760px]:absolute @max-[760px]:right-2 @max-[760px]:top-3">
        <ActionsMenu
          className="size-8"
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

/** Who started a review. The review has only their id, so the name comes from the members of its project. */
function useMaker(review: QCSession, isNear: boolean): string | undefined {
  const { user } = useAuth()
  const isMine = review.created_by !== null && review.created_by === user?.id
  const { data: members } = useQuery({ ...membersQuery(review.project_id), enabled: isNear && review.created_by !== null && !isMine, retry: false })
  if (isMine) return 'you'
  const maker = members?.find(({ user_id }) => user_id === review.created_by)?.user
  return maker?.full_name || maker?.username || undefined
}

/** The next picture to judge, asked for when the row comes near the window. */
function Picture({ reviewId, batch, isNear }: { reviewId: string; batch: string[] | null; isNear: boolean }) {
  const { data, isError } = useQuery({ ...reviewPicturesQuery(batch ?? []), enabled: isNear && batch !== null })
  const picture = data?.[reviewId]?.[0]
  const hasNone = !picture && (batch === null || !!data || isError)
  return (
    <span aria-hidden="true" className={cn('block h-16 w-24 shrink-0 overflow-hidden rounded-xs bg-band', hasNone && '@max-[760px]:hidden')}>
      {!hasNone && <Preview size="1x" strokeWidth={1} picture={isNear ? picture : null} className="size-full" />}
    </span>
  )
}
