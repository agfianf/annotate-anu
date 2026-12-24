/** The images, or crops, that got one verdict, each with a way into the annotation page. */

import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Image as ImageIcon } from '@/components/ui/icons'
import { ErrorState } from '@/components/ui/PageState'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { API_BASE_URL, imagesApi } from '@/lib/api-client'
import { qcClient, VERDICT_LISTS, type ListedVerdict, type VerdictItem } from '@/lib/qc-client'
import { cn } from '@/lib/utils'

const PAGE = 50
const frame = 'h-12 w-16 shrink-0 rounded-md bg-gray-100 object-cover'

function JobImageThumbnail({ item }: { item: VerdictItem }) {
  const { blobUrl, error } = useAuthenticatedImage(imagesApi.getImageUrl(item.s3_key!, String(item.job_id), item.image_id!))
  if (blobUrl) return <img src={blobUrl} alt="" className={frame} />
  return error ? <NoThumbnail /> : <span className="skeleton h-12 w-16 shrink-0" />
}

function NoThumbnail() {
  return (
    <span className={cn(frame, 'flex items-center justify-center text-gray-400')}>
      <ImageIcon className="h-5 w-5" />
    </span>
  )
}

interface RowProps {
  sessionId: string
  item: VerdictItem
  label: string
  tone: string
  onJudgeAgain?: (itemKey: string) => Promise<void>
}

function Row({ sessionId, item, label, tone, onJudgeAgain }: RowProps) {
  const [isLeaving, setIsLeaving] = useState(false)
  const canOpen = item.job_id !== null && item.image_id !== null
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      {item.crop_url ? (
        <img src={`${API_BASE_URL}${item.crop_url}`} alt="" loading="lazy" className={frame} />
      ) : canOpen ? (
        <JobImageThumbnail item={item} />
      ) : (
        <NoThumbnail />
      )}
      <div className="min-w-32 flex-1">
        <p className="truncate text-sm font-medium text-gray-900" title={item.filename ?? undefined}>
          {item.filename ?? 'This image is no longer in the project'}
        </p>
        <p className={cn('text-xs font-medium', tone)}>{label}</p>
      </div>
      <div className="ml-auto flex gap-1">
        {onJudgeAgain && item.image_id && (
          <Button
            variant="ghost"
            size="sm"
            isLoading={isLeaving}
            onClick={() => {
              setIsLeaving(true)
              void onJudgeAgain(item.item_key).finally(() => setIsLeaving(false))
            }}
            aria-label={`Judge ${item.filename} again`}
            title="Take your verdict back and judge it again"
          >
            Judge again
          </Button>
        )}
        {canOpen && (
          <Link
            to="/annotation"
            // `from` and `session` tell the annotation page's back arrow where to return to.
            search={{ jobId: String(item.job_id), imageId: item.image_id!, from: 'qc', session: sessionId }}
            aria-label={`Annotate ${item.filename}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Annotate
          </Link>
        )}
      </div>
    </li>
  )
}

interface VerdictListProps {
  sessionId: string
  verdict: ListedVerdict
  className?: string
  /** Left out for people who may not judge. */
  onJudgeAgain?: (itemKey: string) => Promise<void>
}

export function VerdictList({ sessionId, verdict, className, onJudgeAgain }: VerdictListProps) {
  const { label, tone } = VERDICT_LISTS[verdict]
  const { data, error, isFetching, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['review-items', sessionId, verdict],
    queryFn: ({ pageParam }) => qcClient.listItems(sessionId, verdict, PAGE, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((count, page) => count + page.items.length, 0)
      return last.items.length > 0 && loaded < last.total ? loaded : undefined
    },
    staleTime: 0,
  })

  if (!data) {
    return error ? (
      <ErrorState title="Could not load the list" error={error} onRetry={() => void refetch()} isRetrying={isFetching} className="py-6" />
    ) : (
      <div className={className} role="status" aria-label="Loading the list">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-17 items-center gap-3 px-4">
            <div className="skeleton h-12 w-16" />
            <div className="skeleton h-4 w-40" />
          </div>
        ))}
      </div>
    )
  }

  const items = data.pages.flatMap((page) => page.items)
  const left = data.pages[0].total - items.length
  return (
    <div className={className}>
      <ul className="divide-y divide-gray-100">
        {items.map((item) => (
          <Row key={item.item_key} sessionId={sessionId} item={item} label={label} tone={tone} onJudgeAgain={onJudgeAgain} />
        ))}
      </ul>
      {hasNextPage && (
        <div className="border-t border-gray-100 p-3 text-center">
          <Button variant="ghost" size="sm" onClick={() => void fetchNextPage()} isLoading={isFetchingNextPage}>
            Show more, {left.toLocaleString()} left
          </Button>
        </div>
      )}
    </div>
  )
}
