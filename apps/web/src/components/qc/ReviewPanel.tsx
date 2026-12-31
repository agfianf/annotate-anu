import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ConfigPanel } from '@/components/project-config/ConfigPanel'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ChevronRight, UploadCloud } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { Preview } from '@/components/ui/Preview'
import { formatDate } from '@/lib/format'
import { VERDICTS, type QCSession } from '@/lib/qc-client'
import { countOf, leftText, VERDICT_ORDER, type ReviewProgress } from '@/lib/review-list'
import { REVIEW_PICTURES, reviewPicturesQuery } from '@/lib/review-queries'
import { cn } from '@/lib/utils'
import { reviewSearch } from './links'
import { VerdictDot } from './verdicts'
import { stepOf, whereOf } from './where'

interface ReviewPanelProps {
  review: QCSession
  project: string | undefined
  progress: ReviewProgress
  batch: string[] | null
  mayOnlyLook: boolean
  canManage: boolean
  onClose: () => void
  onPublish: () => void
  onDelete: () => void
}

/** The details of the chosen review: what comes next, what was judged, and what can be done with it. */
export function ReviewPanel({ review, project, progress, batch, mayOnlyLook, canManage, onClose, onPublish, onDelete }: ReviewPanelProps) {
  const { total, left, isFinished } = progress
  return (
    <ConfigPanel
      label={`Details of ${review.name}`}
      title={
        <span title={review.name} className="line-clamp-3 whitespace-normal wrap-anywhere">
          {review.name}
        </span>
      }
      onClose={onClose}
      footer={
        canManage && (
          <>
            <Button variant="ghost-danger" size="sm" className="-ml-3" onClick={onDelete}>
              Delete review
            </Button>
            <Button variant="outline" size="sm" className="ml-auto" onClick={onPublish}>
              <UploadCloud />
              Publish
            </Button>
          </>
        )
      }
    >
      <div className="px-6 py-4">
        {batch && total !== 0 && <Pictures reviewId={review.id} batch={batch} />}
        <p className="text-xs text-gray-600">
          {total === 0 ? 'No annotated images yet. They appear here as soon as somebody annotates one.' : isFinished ? 'Everything is judged' : left === null ? 'Next to judge' : left === 0 ? `Everything is judged, ${leftText(progress)}` : `Next to judge, ${leftText(progress)}`}
        </p>
        {/* Next to the list the row has this button. */}
        <Link to="/dashboard/qc" search={reviewSearch(review.id, isFinished ? { show: 'needs' } : {})} className={cn(buttonVariants({ variant: 'open' }), 'mt-4 w-full lg:hidden')}>
          {stepOf(progress, mayOnlyLook)}
        </Link>
      </div>
      <ListGroup title="Verdicts">
        <ul>
          {VERDICT_ORDER.map((verdict) => {
            const count = countOf(review.stats, verdict)
            const content = (
              <>
                <VerdictDot verdict={verdict} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {VERDICTS[verdict].label}
                  {verdict === 'disputed' && <span className="text-xs text-gray-600">, reviewers did not agree</span>}
                </span>
                <span className="type-figure">{count.toLocaleString()}</span>
                <ChevronRight className={cn('size-3.5 shrink-0 text-gray-600', count === 0 && 'invisible')} />
              </>
            )
            const row = 'flex h-11 items-center gap-2 pl-6 pr-4'
            return (
              <li key={verdict} className="border-b border-rule">
                {count > 0 ? (
                  <Link to="/dashboard/qc" search={reviewSearch(review.id, { show: verdict })} title={`Show the ${VERDICTS[verdict].label.toLowerCase()} ones`} className={cn(row, 'text-gray-900 hover:bg-band focus-visible:-outline-offset-2')}>
                    {content}
                  </Link>
                ) : (
                  <span className={cn(row, 'text-gray-600')}>{content}</span>
                )}
              </li>
            )
          })}
        </ul>
      </ListGroup>
      <dl className="grid grid-cols-[94px_minmax(0,1fr)] gap-x-4 gap-y-2.5 px-6 py-4 text-sm text-gray-900 [&>dt]:text-gray-600">
        <dt>Looks at</dt>
        <dd>{review.mode === 'roi' ? 'Crops by label' : 'Whole images'}</dd>
        {/* The row has it as well, but cuts it off, and is out of sight below the panel on a narrow window. */}
        <dt>Belongs to</dt>
        <dd className="wrap-anywhere">{whereOf({ ...review, mode: 'instance' }, project)}</dd>
        <dt>Started</dt>
        <dd title={new Date(review.created_at).toLocaleString()}>{formatDate(review.created_at)}</dd>
      </dl>
    </ConfigPanel>
  )
}

function Pictures({ reviewId, batch }: { reviewId: string; batch: string[] }) {
  const { data } = useQuery(reviewPicturesQuery(batch))
  const pictures = data?.[reviewId]
  if (data && !pictures?.length) return null
  return (
    <div className="mb-2 grid grid-cols-3 gap-1">
      {Array.from({ length: pictures?.length ?? REVIEW_PICTURES }, (_, index) => (
        <Preview key={index} size="1x" picture={pictures?.[index]} className="aspect-[112/78] rounded-xs" />
      ))}
    </div>
  )
}
