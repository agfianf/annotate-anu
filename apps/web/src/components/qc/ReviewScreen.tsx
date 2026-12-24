/** One review: judge images one after the other by key or button, or crops in a grid. */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { ArrowLeft, CheckCircle2, RotateCcw, ThumbsDown, UploadCloud, Wrench } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { isDialogOpen } from '@/hooks/useDialog'
import { useProjectRoles } from '@/hooks/useProjectRoles'
import { imagesApi } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { qcClient, VERDICT_LISTS, type ListedVerdict, type QCItem, type QCStats, type Verdict } from '@/lib/qc-client'
import { reviewsQuery } from '@/lib/queries'
import { canManageReview, hasProjectRole } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { InstanceQCViewer } from './InstanceQCViewer'
import { LookOnlyNote, LookOnlyPager } from './LookOnly'
import { PublishDialog } from './PublishDialog'
import { ROITileGrid } from './ROITileGrid'
import { VerdictList } from './VerdictList'

const VERDICTS: { id: Verdict; label: string; key: string; icon: typeof Wrench; tone: string }[] = [
  { id: 'bad', label: 'Bad', key: 'A', icon: ThumbsDown, tone: 'bg-red-600 hover:bg-red-700' },
  { id: 'refine', label: 'Refine', key: 'S', icon: Wrench, tone: 'bg-amber-700 hover:bg-amber-800' },
  { id: 'good', label: 'Good', key: 'D', icon: CheckCircle2, tone: 'bg-success-600 hover:bg-success-700' },
]
const KEYS: Record<string, Verdict> = {
  a: 'bad', arrowleft: 'bad', s: 'refine', arrowdown: 'refine', d: 'good', arrowright: 'good',
}
const PAGE = 25
/** The most the API gives at once. Viewers get it because no image ever leaves their list, so there is no next page. */
const MOST_AT_ONCE = 200

const imageUrl = (item: QCItem) =>
  imagesApi.getFullImageUrl(item.s3_key, item.job_id ? String(item.job_id) : undefined, item.image_id)

/** Loads the next image while the current one is judged. */
function Preload({ item }: { item: QCItem }) {
  useAuthenticatedImage(imageUrl(item))
  return null
}

const countOf = (stats: QCStats | undefined, verdict: ListedVerdict) => stats?.by_verdict[verdict] ?? 0

/** Resolves when the image is there to judge, or a message has said why not. */
type JudgeAgain = (itemKey: string) => Promise<void>

/** What is left to do once every image has its verdict: the bad ones and those that need work. */
interface NextWorkProps {
  sessionId: string
  stats?: QCStats
  onJudgeAgain: JudgeAgain
}

function NextWork({ sessionId, stats, onJudgeAgain }: NextWorkProps) {
  const lists = (['bad', 'refine'] as const).filter((verdict) => countOf(stats, verdict) > 0)
  if (lists.length === 0) return null
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-6">
      {lists.map((verdict) => (
        <section key={verdict} aria-labelledby={`list-${verdict}`} className="surface overflow-hidden">
          <h2 id={`list-${verdict}`} className="border-b border-gray-100 px-4 py-3 font-semibold text-gray-900">
            {VERDICT_LISTS[verdict].label}, {countOf(stats, verdict).toLocaleString()}
          </h2>
          <VerdictList sessionId={sessionId} verdict={verdict} onJudgeAgain={onJudgeAgain} />
        </section>
      ))}
    </div>
  )
}

interface InstanceReviewProps {
  sessionId: string
  mayOnlyLook: boolean
  stats?: QCStats
  onStats: (stats: QCStats) => void
  /** How many verdicts of this visit can be taken back. */
  onUndoCount: (count: number) => void
  /** Filled with the undo action, for the button in the header. */
  undoRef: React.RefObject<(() => void) | null>
  /** Filled with what takes a verdict back and shows that image next, for the lists in the header. */
  judgeAgainRef: React.RefObject<JudgeAgain | null>
}

function InstanceReview({ sessionId, mayOnlyLook, stats, onStats, onUndoCount, undoRef, judgeAgainRef }: InstanceReviewProps) {
  const [queue, setQueue] = useState<QCItem[] | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isBusy, setIsBusy] = useState(false)
  const judged = useRef<string[]>([])
  /** The image to judge again. It stays first however often the queue loads. */
  const wanted = useRef<string | null>(null)
  const lastLoad = useRef(0)
  const [position, setPosition] = useState(0)
  const current = queue?.[position]
  const upcoming = queue?.[position + 1]

  /** Resolves to false when the images could not be loaded. */
  const load = useCallback(
    (): Promise<boolean> => {
      const thisLoad = ++lastLoad.current
      return qcClient.getQueue(sessionId, mayOnlyLook || wanted.current ? MOST_AT_ONCE : PAGE).then(
        (result) => {
          if (thisLoad !== lastLoad.current) return true
          // An answer can be older than the last verdict; do not bring a judged image back.
          const items = result.items.filter((item) => !judged.current.includes(item.item_key))
          const first = items.findIndex((item) => item.item_key === wanted.current)
          if (first > 0) items.unshift(...items.splice(first, 1))
          if (wanted.current && first < 0) {
            wanted.current = null
            toast('Your verdict was taken back. The image comes up later, unless it has no annotations left.')
          }
          setQueue(items)
          setRemaining(result.remaining - (result.items.length - items.length))
          setLoadError(null)
          setIsLoading(false)
          return true
        },
        (error: unknown) => {
          if (thisLoad !== lastLoad.current) return true
          setLoadError(error)
          setIsLoading(false)
          return false
        }
      )
    },
    [sessionId, mayOnlyLook]
  )

  useEffect(() => {
    void load()
  }, [load])

  const reload = useCallback(() => {
    setIsLoading(true)
    return load()
  }, [load])

  const submit = useCallback(
    async (verdict: Verdict) => {
      if (!current || !queue || isBusy) return
      setIsBusy(true)
      try {
        const result = await qcClient.recordVerdict(sessionId, {
          item_key: current.item_key,
          verdict,
          image_id: current.image_id,
        })
        judged.current = [current.item_key, ...judged.current]
        if (wanted.current === current.item_key) wanted.current = null
        onUndoCount(judged.current.length)
        onStats(result.stats)
        // More images can have arrived while the verdict was being saved
        setQueue((latest) => latest && latest.filter((item) => item.item_key !== current.item_key))
        setRemaining((count) => Math.max(0, count - 1))
        if (queue.length <= 5) void reload()
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'The verdict was not saved. Try again.'))
      } finally {
        setIsBusy(false)
      }
    },
    [current, queue, isBusy, sessionId, reload, onStats, onUndoCount]
  )

  /** Brings an image back whose verdict was taken back. */
  const bringBack = useCallback(async () => {
    setRemaining((count) => count + 1)
    if (!(await reload())) toast.error('Your verdict was taken back, but the image could not be loaded. It comes back with the next images.')
  }, [reload])

  const undo = useCallback(async () => {
    const [last, ...rest] = judged.current
    if (!last || isBusy) return
    setIsBusy(true)
    try {
      const result = await qcClient.undo(sessionId, last)
      judged.current = rest
      onUndoCount(rest.length)
      onStats(result.stats)
      await bringBack()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The verdict could not be taken back'))
    } finally {
      setIsBusy(false)
    }
  }, [isBusy, sessionId, bringBack, onStats, onUndoCount])

  const judgeAgain = useCallback<JudgeAgain>(
    async (itemKey) => {
      if (isBusy) return
      setIsBusy(true)
      try {
        const result = await qcClient.undo(sessionId, itemKey)
        judged.current = judged.current.filter((key) => key !== itemKey)
        wanted.current = itemKey
        onUndoCount(judged.current.length)
        onStats(result.stats)
        await bringBack()
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'The verdict could not be taken back'))
      } finally {
        setIsBusy(false)
      }
    },
    [isBusy, sessionId, bringBack, onStats, onUndoCount]
  )

  useEffect(() => {
    undoRef.current = () => void undo()
    judgeAgainRef.current = judgeAgain
  }, [undoRef, undo, judgeAgainRef, judgeAgain])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (isDialogOpen() || target.closest('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if (mayOnlyLook) {
        const next = position + (key === 'arrowright' ? 1 : key === 'arrowleft' ? -1 : 0)
        if (queue?.[next]) setPosition(next)
        return
      }
      if (event.ctrlKey || event.metaKey) {
        if (key !== 'z' || event.shiftKey) return
        event.preventDefault()
        void undo()
      } else if (KEYS[key] && !event.altKey && !event.repeat) {
        event.preventDefault()
        void submit(KEYS[key])
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [submit, undo, mayOnlyLook, position, queue])

  // An empty queue says nothing about what is left until the last load has answered
  if (!current && isLoading) return <div className="skeleton m-3 flex-1" role="status" aria-label="Loading the images" />
  if (!current && loadError) return <ErrorState title="Could not load the images" error={loadError} onRetry={() => void reload()} />
  if (!current) {
    const isDone = !mayOnlyLook && countOf(stats, 'bad') + countOf(stats, 'refine') > 0
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <EmptyState
          icon={CheckCircle2}
          title={mayOnlyLook ? 'No annotated images yet' : 'Nothing left to review'}
          className={isDone ? 'pb-6 pt-8' : 'm-auto'}
          action={
            <Link
              to="/dashboard/qc"
              className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              Back to the reviews
            </Link>
          }
        >
          {mayOnlyLook
            ? 'They appear here as soon as somebody annotates one.'
            : isDone
              ? 'Every annotated image here has your verdict. These still need work:'
              : 'Every annotated image here has your verdict.'}
        </EmptyState>
        {isDone && <NextWork sessionId={sessionId} stats={stats} onJudgeAgain={judgeAgain} />}
      </div>
    )
  }

  return (
    <>
      <div className="min-h-0 flex-1 p-3">
        {/* A new viewer per image: a broken one must not mark the next as broken. */}
        <InstanceQCViewer key={current.item_key} item={current} imageUrl={imageUrl(current)} />
        {upcoming && <Preload key={upcoming.item_key} item={upcoming} />}
      </div>
      {mayOnlyLook ? (
        <LookOnlyNote>
          <LookOnlyPager position={position} count={queue?.length ?? 0} hasMore={remaining > (queue?.length ?? 0)} onMove={setPosition} />
        </LookOnlyNote>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-gray-200 bg-white px-4 py-3 sm:gap-3">
          {VERDICTS.map(({ id, label, key, icon: Icon, tone }) => (
            <button
              key={id}
              type="button"
              onClick={() => void submit(id)}
              aria-disabled={isBusy}
              aria-keyshortcuts={key}
              className={cn(
                'flex items-center gap-2 rounded-lg px-4 py-2.5 font-medium text-white transition-[background-color,transform] duration-150 active:scale-[0.98] motion-reduce:active:scale-100 sm:px-6',
                tone
              )}
            >
              <Icon className="h-5 w-5" />
              {label}
              <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 text-xs sm:block" aria-hidden="true">
                {key}
              </kbd>
            </button>
          ))}
          <span className="w-full text-center text-sm tabular-nums text-gray-600 sm:w-auto" aria-live="polite">
            {remaining.toLocaleString()} left
          </span>
        </div>
      )}
    </>
  )
}

export function ReviewScreen({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient()
  const { data: session, error, isFetching, refetch } = useQuery({
    queryKey: ['review', sessionId],
    queryFn: () => qcClient.getSession(sessionId),
    staleTime: 0,
  })
  const [liveStats, setLiveStats] = useState<QCStats | null>(null)
  const [undoCount, setUndoCount] = useState(0)
  const [isPublishing, setIsPublishing] = useState(false)
  // Kept until it is closed, so that coming back from the annotation page finds it open.
  const listKey = `review-list-${sessionId}`
  const [openList, setOpenListState] = useState(() => sessionStorage.getItem(listKey) as ListedVerdict | null)
  const setOpenList = (verdict: ListedVerdict | null) => {
    if (verdict) sessionStorage.setItem(listKey, verdict)
    else sessionStorage.removeItem(listKey)
    setOpenListState(verdict)
  }
  const undoRef = useRef<(() => void) | null>(null)
  const judgeAgainRef = useRef<JudgeAgain | null>(null)
  const stats = liveStats ?? session?.stats
  const { user } = useAuth()
  const role = useProjectRoles(session ? [session.project_id] : []).get(session?.project_id ?? 0)
  // Until the role is known the verdict buttons show, as for nearly everybody; the API has the last word.
  const mayOnlyLook = role !== undefined && !hasProjectRole(role, 'annotator')
  const mayPublish = !!session && canManageReview(role, session, user?.id)

  const handleStats = useCallback(
    (next: QCStats) => {
      setLiveStats(next)
      void queryClient.invalidateQueries({ queryKey: reviewsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: ['review-items', sessionId] })
    },
    [queryClient, sessionId]
  )

  if (!session && error) {
    const isMissing = (error as { response?: { status?: number } }).response?.status === 404
    const back = (
      <Link to="/dashboard/qc" className="font-medium text-brand-700 hover:underline">
        All reviews
      </Link>
    )
    return (
      <div className="surface">
        {isMissing ? (
          <EmptyState title="This review does not exist" action={back}>
            It may have been deleted, or you are not a member of its project.
          </EmptyState>
        ) : (
          <ErrorState title="Could not open the review" error={error} onRetry={() => void refetch()} isRetrying={isFetching} action={back} />
        )}
      </div>
    )
  }

  const counted = (['good', 'refine', 'bad', 'disputed'] as const).filter((verdict) => verdict !== 'disputed' || countOf(stats, verdict) > 0)

  return (
    <div className="surface flex h-[calc(100dvh-6.5rem)] min-h-96 flex-col overflow-hidden lg:h-[calc(100dvh-4rem)]">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-gray-200 px-3 py-2">
        <Link
          to="/dashboard/qc"
          aria-label="All reviews"
          title="All reviews"
          className="rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="min-w-0 truncate font-semibold text-gray-900">
          {session?.name ?? <span className="skeleton block h-5 w-40" />}
        </h1>
        {stats && (
          <div className="-mx-1.5 flex flex-wrap text-sm tabular-nums" role="group" aria-label="Images by verdict">
            {counted.map((verdict) => {
              const count = countOf(stats, verdict)
              const { label, tone } = VERDICT_LISTS[verdict]
              return (
                <button
                  key={verdict}
                  type="button"
                  onClick={() => setOpenList(verdict)}
                  disabled={count === 0}
                  title={count > 0 ? `Show the ${label.toLowerCase()} ones` : undefined}
                  className={cn('rounded-md px-1.5 py-1 underline-offset-2 transition-colors enabled:underline enabled:decoration-dotted enabled:hover:bg-gray-100', tone)}
                >
                  {count.toLocaleString()} {label.toLowerCase()}
                </button>
              )
            })}
          </div>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {session?.mode === 'instance' && !mayOnlyLook && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => undoRef.current?.()}
              disabled={undoCount === 0}
              title="Take back the last verdict (Ctrl+Z)"
            >
              <RotateCcw />
              Undo
            </Button>
          )}
          {mayPublish && (
            <Button variant="outline" size="sm" onClick={() => setIsPublishing(true)}>
              <UploadCloud />
              Publish
            </Button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col bg-gray-50">
        {session?.mode === 'roi' ? (
          <ROITileGrid sessionId={session.id} mayOnlyLook={mayOnlyLook} onStats={handleStats} judgeAgainRef={judgeAgainRef} />
        ) : session ? (
          <InstanceReview
            sessionId={session.id}
            mayOnlyLook={mayOnlyLook}
            stats={stats}
            onStats={handleStats}
            onUndoCount={setUndoCount}
            undoRef={undoRef}
            judgeAgainRef={judgeAgainRef}
          />
        ) : (
          <div className="skeleton m-3 flex-1" role="status" aria-label="Loading the review" />
        )}
      </div>
      {openList && countOf(stats, openList) > 0 && (
        <Modal
          isOpen
          onClose={() => setOpenList(null)}
          title={`${VERDICT_LISTS[openList].label}, ${countOf(stats, openList).toLocaleString()}`}
          description={openList === 'disputed' ? 'The reviewers did not agree on these.' : undefined}
        >
          <VerdictList
            sessionId={sessionId}
            verdict={openList}
            className="-mx-4"
            onJudgeAgain={mayOnlyLook ? undefined : (itemKey) => (judgeAgainRef.current?.(itemKey) ?? Promise.resolve()).then(() => setOpenList(null))}
          />
        </Modal>
      )}
      {isPublishing && session && <PublishDialog session={session} onClose={() => setIsPublishing(false)} />}
    </div>
  )
}
