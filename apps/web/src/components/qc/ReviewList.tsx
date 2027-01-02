/** The reviews of quality: what is left to judge, what is finished, and the details of the chosen one. */

import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useDeferredValue, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { ListBar, ListFrame, ListHead } from '@/components/project-config/ListParts'
import { focusRow } from '@/components/project-config/rows'
import { doDetailsCover } from '@/components/tasks/details-cover'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { FilterMenu } from '@/components/ui/FilterMenu'
import { ClipboardCheck, Plus, Search } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { SearchField } from '@/components/ui/SearchField'
import { useAuth } from '@/contexts/AuthContext'
import { useProjectRoles } from '@/hooks/useProjectRoles'
import { useWarmUp } from '@/hooks/useWarmUp'
import { usePageTitle } from '@/hooks/usePageTitle'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { PREVIEW_IDS } from '@/lib/previews'
import { qcClient, VERDICTS, type QCSession, type QCStats } from '@/lib/qc-client'
import { projectsQuery, reviewsQuery } from '@/lib/queries'
import { batchesOf, countOf, filterReviews, progressOf, VERDICT_ORDER } from '@/lib/review-list'
import { cropCountQuery, reviewPicturesQuery } from '@/lib/review-queries'
import { canManageReview, hasProjectRole } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { NewSessionDialog } from './NewSessionDialog'
import { PublishDialog } from './PublishDialog'
import { ReviewPanel } from './ReviewPanel'
import { REVIEW_COLUMNS, ReviewRow } from './ReviewRow'
import { goodShare } from './share'
import { VerdictBar, VerdictDot } from './verdicts'

const FOLDED = 'quality-folded'

function readFolded(): string[] {
  try {
    const folded: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? '[]')
    return Array.isArray(folded) ? folded.map(String) : []
  } catch {
    return []
  }
}

const NO_REVIEWS: QCSession[] = []
const totalsOf = (results: { data: { total: number } | undefined }[]) => results.map(({ data }) => data?.total)

export function ReviewList() {
  usePageTitle('Quality')
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  // `review` is not in the schema of the route, which lets it through. An id that is no longer there just opens nothing.
  const search = useSearch({ strict: false }) as { projectId?: string; review?: string }
  const projectId = search.projectId ? Number(search.projectId) : undefined
  const { data, error, isFetching, refetch } = useQuery(reviewsQuery)
  const reviews = data ?? NO_REVIEWS
  const { data: projects } = useQuery(projectsQuery())
  const projectNames = useMemo(() => new Map(projects?.map(({ id, name }) => [id, name])), [projects])
  const [text, setText] = useState('')
  const appliedText = useDeferredValue(text)
  const [folded, setFolded] = useState(readFolded)
  const [isCreating, setIsCreating] = useState(false)
  const [toPublish, setToPublish] = useState<QCSession | null>(null)
  const [toDelete, setToDelete] = useState<QCSession | null>(null)
  const roles = useProjectRoles(reviews.map((review) => review.project_id))

  const batches = useMemo(() => batchesOf(reviews.map(({ id }) => id), PREVIEW_IDS), [reviews])
  // The newest reviews tell whether the server has pictures at all. Without them no row keeps room for any.
  const { isError: hasNoPictures } = useQuery(reviewPicturesQuery([...batches.values()][0] ?? []))
  const crops = useMemo(() => reviews.filter(({ mode, total_items, total_crops }) => mode === 'roi' && total_items !== 0 && total_crops === undefined), [reviews])
  const cropCounts = useQueries({ queries: crops.map(({ id }) => cropCountQuery(id)), combine: totalsOf })
  const progress = useMemo(() => {
    const cropsIn = new Map(crops.map(({ id }, index) => [id, cropCounts[index]]))
    return new Map(reviews.map((review) => [review.id, progressOf(review, cropsIn.get(review.id))]))
  }, [reviews, crops, cropCounts])

  const shown = useMemo(() => filterReviews(reviews, appliedText, projectId, (id) => projectNames.get(id) ?? ''), [reviews, appliedText, projectId, projectNames])
  const groups = [
    { id: 'open', title: 'To judge', reviews: shown.filter(({ id }) => !progress.get(id)!.isFinished) },
    { id: 'finished', title: 'Finished', reviews: shown.filter(({ id }) => progress.get(id)!.isFinished) },
  ]
  /** With only one group in sight its name would say nothing. */
  const isGrouped = groups.every((group) => group.reviews.length > 0)
  useWarmUp(groups[0].reviews.slice(0, 4).map(({ id }) => ({ to: '/dashboard/qc', search: { sessionId: id } })))
  const chosen = reviews.find(({ id }) => id === search.review)
  const withReviews = useMemo(() => {
    const ids = new Set([...reviews.map((review) => review.project_id), ...(projectId === undefined ? [] : [projectId])])
    return [...ids].map((id) => ({ id, name: projectNames.get(id) ?? `Project ${id}` })).sort((a, b) => a.name.localeCompare(b.name))
  }, [reviews, projectNames, projectId])

  /** Details that cover the page are a step in the history, so that going back closes them. Next to the list they are not. */
  const choose = useCallback(
    (review: string | undefined) => {
      const { search: now, state } = router.state.location
      if ((now as { review?: string }).review === review) return
      if (review === undefined && (state as { isReviewOnTop?: boolean }).isReviewOnTop) return router.history.back()
      const covers = review !== undefined && doDetailsCover()
      void navigate({
        to: '.',
        search: ((previous: object) => ({ ...previous, review })) as never,
        replace: !covers,
        state: covers ? ({ isReviewOnTop: true } as never) : true,
        resetScroll: false,
      })
    },
    [navigate, router]
  )

  const close = useCallback(() => {
    focusRow((router.state.location.search as { review?: string }).review)
    choose(undefined)
  }, [choose, router])

  const chooseProject = (id: string) =>
    void navigate({ to: '.', search: ((previous: object) => ({ ...previous, projectId: id || undefined })) as never, replace: true, resetScroll: false })

  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id]
    setFolded(next)
    try {
      localStorage.setItem(FOLDED, JSON.stringify(next))
    } catch {
      // Private mode or a full store: the group just opens again next time.
    }
  }

  const remove = async (review: QCSession) => {
    try {
      await qcClient.deleteSession(review.id)
      toast.success(`${review.name} was deleted`)
      if (chosen?.id === review.id) choose(undefined)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The review could not be deleted'))
    }
    void queryClient.invalidateQueries({ queryKey: reviewsQuery.queryKey })
  }

  const about = (review: QCSession) => {
    const role = roles.get(review.project_id)
    return {
      review,
      project: projectNames.get(review.project_id),
      progress: progress.get(review.id)!,
      batch: hasNoPictures ? null : (batches.get(review.id) ?? null),
      // Until the role is known it reads as for nearly everybody.
      mayOnlyLook: role !== undefined && !hasProjectRole(role, 'annotator'),
      canManage: canManageReview(role, review, user?.id),
    }
  }

  const newReview = (
    <Button onClick={() => setIsCreating(true)}>
      <Plus />
      New review
    </Button>
  )

  return (
    <>
      <PageHeader title="Quality">{(!data || data.length > 0) && newReview}</PageHeader>
      <div className="page-sheet flex items-start lg:h-[calc(100dvh-69px)] lg:items-stretch">
        <ListFrame chosen={chosen?.id} onChoose={choose}>
          {!data ? (
            error ? (
              <ErrorState title="Could not load the reviews" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
            ) : (
              <ListSkeleton />
            )
          ) : data.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title="No reviews yet" action={<Button onClick={() => setIsCreating(true)}>Start a review</Button>}>
              A review shows the annotated images of a project or a job one by one. You judge each with a single key.
            </EmptyState>
          ) : (
            <>
              <Finding reviews={reviews} />
              <ListBar>
                <SearchField label="Find a review" value={text} onChange={setText} className="flex-1 @min-[520px]:max-w-80" />
                <FilterMenu count={projectId === undefined ? 0 : 1} onClear={() => chooseProject('')}>
                  <Choice isField label="Project" value={projectId === undefined ? '' : String(projectId)} onChange={chooseProject}>
                    <option value="">Any project</option>
                    {withReviews.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </Choice>
                </FilterMenu>
                <span className="sr-only" aria-live="polite">
                  {(appliedText || projectId !== undefined) && `${shown.length.toLocaleString()} of ${plural(reviews.length, 'review')}`}
                </span>
              </ListBar>
              {shown.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No review matches the filter"
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setText('')
                        chooseProject('')
                      }}
                    >
                      Clear the filter
                    </Button>
                  }
                />
              ) : (
                <>
                  <ListHead
                    // Two grey strips one below the other would look like one thick one.
                    className={cn('@max-[760px]:hidden @min-[760px]:gap-x-6', isGrouped && 'bg-white', REVIEW_COLUMNS)}
                    columns={
                      <>
                        <span className="col-span-2">Review</span>
                        <span>Judged</span>
                        <span>Verdicts</span>
                      </>
                    }
                  />
                  {groups.map((group) => {
                    if (group.reviews.length === 0) return null
                    const rows = (
                      <ul key={group.id} aria-label={isGrouped ? undefined : group.title}>
                        {group.reviews.map((review) => (
                          <ReviewRow key={review.id} {...about(review)} isChosen={review.id === chosen?.id} onChoose={choose} onPublish={setToPublish} onDelete={setToDelete} />
                        ))}
                      </ul>
                    )
                    if (!isGrouped) return rows
                    return (
                      <ListGroup key={group.id} title={group.title} count={group.reviews.length} isOpen={!folded.includes(group.id)} onToggle={() => fold(group.id)}>
                        {rows}
                      </ListGroup>
                    )
                  })}
                </>
              )}
            </>
          )}
        </ListFrame>
        {chosen && <ReviewPanel key={chosen.id} {...about(chosen)} onClose={close} onPublish={() => setToPublish(chosen)} onDelete={() => setToDelete(chosen)} />}
      </div>

      {isCreating && (
        <NewSessionDialog
          projectId={projectId}
          onClose={() => setIsCreating(false)}
          onCreated={(review) => {
            void queryClient.invalidateQueries({ queryKey: reviewsQuery.queryKey })
            void navigate({ to: '/dashboard/qc', search: { sessionId: review.id } })
          }}
        />
      )}
      {toPublish && <PublishDialog session={toPublish} onClose={() => setToPublish(null)} />}
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete ${toDelete?.name}?`}
        message={`Its ${plural(toDelete?.stats?.reviewed ?? 0, 'verdict')} are deleted too. Publish them first if you need them. This cannot be undone.`}
        confirmText="Delete review"
        isDangerous
      />
    </>
  )
}

/** How good everything is that was judged, over all reviews. Without a verdict there is nothing to say. */
function Finding({ reviews }: { reviews: QCSession[] }) {
  const judged = reviews.filter(({ stats }) => (stats?.reviewed ?? 0) > 0)
  if (judged.length === 0) return null
  const sum = (count: (stats: QCStats) => number) => judged.reduce((total, { stats }) => total + count(stats!), 0)
  const by_verdict = Object.fromEntries(VERDICT_ORDER.map((verdict) => [verdict, sum((stats) => countOf(stats, verdict))]))
  const reviewed = sum((stats) => stats.reviewed)
  const stats: QCStats = { by_verdict, reviewed, settled: 0, disputed: by_verdict.disputed, avg_agreement: 0 }
  const isOf = (mode: QCSession['mode']) => judged.some((review) => review.mode === mode)
  const things = [isOf('instance') && 'images', isOf('roi') && 'crops'].filter(Boolean).join(' and ')
  return (
    <section aria-labelledby="quality-finding" className="border-b border-rule px-4 py-5 sm:px-6">
      <h2 id="quality-finding" className="type-finding text-gray-900">
        {goodShare(by_verdict.good, reviewed)}% of the judged {things} are good
      </h2>
      <VerdictBar stats={stats} total={reviewed} className="mt-3 h-2.5 *:rounded-xs" />
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
        {VERDICT_ORDER.map((verdict) => (
          <li key={verdict} className="flex items-center gap-2 text-sm text-gray-900">
            <VerdictDot verdict={verdict} />
            {VERDICTS[verdict].label}
            <span className="type-figure text-gray-600">{by_verdict[verdict].toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading the reviews">
      <div className="flex h-[52px] items-center gap-2 border-b border-rule px-4 sm:px-6">
        <span className="skeleton h-9 w-60 @max-[520px]:w-full" />
        <span className="skeleton h-9 w-24 @max-[520px]:hidden" />
      </div>
      <div className="h-10 border-b border-rule bg-band @max-[760px]:hidden" />
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex h-[88px] items-center gap-6 border-b border-rule px-4 sm:px-6">
          <span className="skeleton h-16 w-24" />
          <span className="skeleton h-4 w-36" />
          <span className="skeleton ml-auto h-2.5 w-64 @max-[760px]:hidden" />
        </div>
      ))}
    </div>
  )
}
