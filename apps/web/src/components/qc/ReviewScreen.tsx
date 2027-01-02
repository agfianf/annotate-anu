/** One review: judge images one after the other by key or button, or crops in a grid, and see what was judged. */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { buttonVariants } from '@/components/ui/button-variants'
import { CheckCircle2 } from '@/components/ui/icons'
import { useAuth } from '@/contexts/AuthContext'
import { getStoredUser } from '@/lib/api-client'
import { isDialogOpen } from '@/hooks/useDialog'
import { useProjectRoles } from '@/hooks/useProjectRoles'
import { usePageTitle } from '@/hooks/usePageTitle'
import { getApiErrorMessage } from '@/lib/api-error'
import { qcClient, type QCSession, type QCStats, type Verdict } from '@/lib/qc-client'
import { LAST_JUDGED, ReviewFlow } from '@/lib/review-flow'
import { countInTab, countOf, isResultTab, itemOf, progressOf, REASONS, VERDICT_ORDER, type ResultTab } from '@/lib/review-list'
import { cropCountQuery, invalidateReview, reviewQuery } from '@/lib/review-queries'
import { canManageReview, hasProjectRole } from '@/lib/roles'
import { VerdictOutbox, type Vote } from '@/lib/verdict-outbox'
import { flowFor, holdFlow, retryVerdictsOf, unsavedVerdicts } from '@/lib/verdict-savers'
import { JudgeSkeleton, JudgeView } from './JudgeView'
import { reviewSearch } from './links'
import { Reasons } from './Reasons'
import { ResultsView } from './ResultsView'
import { PlainHeader, ReviewHeader } from './ReviewHeader'
import { ROITileGrid } from './ROITileGrid'
import { SaveNotice } from './SaveNotice'
import { UnsavedVerdicts } from './UnsavedVerdicts'

const KEYS: Record<string, Verdict> = {
  a: 'bad', arrowleft: 'bad', s: 'refine', arrowdown: 'refine', d: 'good', arrowright: 'good',
}

// Also for verdicts that wait for their user to sign in again.
window.addEventListener('beforeunload', (event) => {
  if (unsavedVerdicts(getStoredUser()?.id) > 0) event.preventDefault()
})
window.addEventListener('online', () => {
  const user = getStoredUser()
  if (user) retryVerdictsOf(user.id)
})

/** Requests carry the session that this browser has at the moment, which another tab may have changed. */
async function asUser<T>(userId: string, send: () => Promise<T>): Promise<T> {
  const current = getStoredUser()?.id
  if (current !== userId) throw new Error(current ? 'Somebody else is signed in now. Sign in as before to save these verdicts.' : 'You are signed out. Sign in again to save.')
  return send()
}

/** One message however many fail. How many is said on the page, where it stays until they are saved. */
const sayFailed = (error: unknown, wanted: Vote | null) => void toast.error(getApiErrorMessage(error, wanted ? 'The verdict was not saved. Try again.' : 'The verdict could not be taken back'), { id: 'verdict-not-saved' })

/** The page fills the window, below the bar with the menu on a narrow one. */
const Frame = ({ children }: { children: ReactNode }) => <div className="flex h-[calc(100dvh-65px)] min-h-[30rem] flex-col lg:h-dvh">{children}</div>

export function ReviewScreen({ sessionId }: { sessionId: string }) {
  const { data: session, error, isFetching, refetch } = useQuery(reviewQuery(sessionId))
  usePageTitle('Quality', session?.name)
  const role = useProjectRoles(session ? [session.project_id] : []).get(session?.project_id ?? 0)

  if (session) {
    const Review = session.mode === 'roi' ? CropReview : ImageReview
    // Until the role is known the verdict buttons show, as for nearly everybody; the API has the last word.
    return <Review session={session} mayOnlyLook={role !== undefined && !hasProjectRole(role, 'annotator')} />
  }
  if (!error) {
    return (
      <Frame>
        <PlainHeader title={<span className="skeleton block h-5 w-40" />} />
        <JudgeSkeleton />
      </Frame>
    )
  }
  const isMissing = (error as { response?: { status?: number } }).response?.status === 404
  const back = (
    <Link to="/dashboard/qc" className="font-medium text-brand-700 hover:underline">
      All reviews
    </Link>
  )
  return (
    <>
      <PlainHeader title="Review" />
      {isMissing ? (
        <EmptyState title="This review does not exist" action={back}>
          It may have been deleted, or you are not a member of its project.
        </EmptyState>
      ) : (
        <ErrorState title="Could not open the review" error={error} onRetry={() => void refetch()} isRetrying={isFetching} action={back} />
      )}
    </>
  )
}

/** The first list that has something in it. */
const bestTab = (stats: QCStats | undefined): ResultTab => (countInTab(stats, 'needs') > 0 || countOf(stats, 'good') === 0 ? 'needs' : 'good')

/** Which part of a review is open is in the address, so that going back works. */
function useReviewPlace(sessionId: string) {
  const navigate = useNavigate()
  const { show, image } = useSearch({ strict: false }) as { show?: unknown; image?: string }
  const go = useCallback((search: { show?: ResultTab }, replace: boolean) => void navigate({ to: '/dashboard/qc', search: reviewSearch(sessionId, search), replace, resetScroll: false }), [navigate, sessionId])
  return {
    image,
    isResults: isResultTab(show),
    /** Null for whoever arrives without naming one. */
    tab: isResultTab(show) ? show : null,
    openResults: (tab: ResultTab) => go({ show: tab }, false),
    chooseTab: (tab: ResultTab) => go({ show: tab }, true),
    leaveResults: useCallback((replace = false) => go({}, replace), [go]),
  }
}

function useMayPublish(session: QCSession) {
  const { user } = useAuth()
  return canManageReview(useProjectRoles([session.project_id]).get(session.project_id), session, user?.id)
}

interface ReviewProps {
  session: QCSession
  mayOnlyLook: boolean
}

const NoImages = () => (
  <EmptyState
    icon={CheckCircle2}
    title="No annotated images yet"
    className="m-auto"
    action={
      <Link to="/dashboard/qc" className={buttonVariants()}>
        Back to the reviews
      </Link>
    }
  >
    They appear here as soon as somebody annotates one.
  </EmptyState>
)

function ImageReview({ session, mayOnlyLook }: ReviewProps) {
  const sessionId = session.id
  const queryClient = useQueryClient()
  const place = useReviewPlace(sessionId)
  const linked = place.image
  const [userId] = useState(() => getStoredUser()?.id ?? '')
  const [flow] = useState(() =>
    flowFor(userId, sessionId, () => {
      const created: ReviewFlow = new ReviewFlow(
        {
          queue: (limit, withJudged) => qcClient.getQueue(sessionId, limit, withJudged),
          save: (item_key, image_id, { verdict, tag }) => asUser(userId, () => qcClient.recordVerdict(sessionId, { item_key, image_id, verdict, tag })).then(({ stats }) => stats),
          undo: (itemKey) => asUser(userId, () => qcClient.undo(sessionId, itemKey)).then(({ stats }) => stats),
          find: (itemKey) => qcClient.findItem(sessionId, itemKey),
          stats: () => qcClient.getSession(sessionId).then(({ stats }) => stats!),
        },
        {
          onFailed: sayFailed,
          onSettled: () => invalidateReview(queryClient, sessionId, created.getState().stats),
          onMissing: (count) => void toast(`Your ${count === 1 ? 'verdict was' : 'verdicts were'} taken back. ${count === 1 ? 'The image comes up later, unless it has' : `${count.toLocaleString()} of the images come up later, unless they have`} no annotations left.`),
          onLinkMissing: () => void toast('That image is not among those of this review that could be loaded.'),
        }
      )
      if (linked) created.setLink(linked)
      return created
    })
  )
  useEffect(() => holdFlow(userId, sessionId, flow), [userId, sessionId, flow])
  const state = useSyncExternalStore(flow.subscribe, flow.getState)
  const { leaveResults } = place
  const best = bestTab(state.stats)
  const mayPublish = useMayPublish(session)
  const [placeholders, setPlaceholders] = useState(() => (mayOnlyLook ? 0 : Math.min(LAST_JUDGED, session.stats?.reviewed ?? 0)))

  useEffect(() => flow.setStats(session.stats), [flow, session.stats])

  useEffect(() => {
    flow.setLookOnly(mayOnlyLook)
    let isGone = false
    void flow.load().then(async (isLoaded) => {
      if (isGone) return
      if (!isLoaded) return setPlaceholders(0)
      if (!mayOnlyLook) {
        const earlier = await readEarlier(session, flow.getState().remaining ?? 0).catch(() => [])
        if (!isGone && earlier.length > 0) flow.setEarlier(earlier)
      }
      if (!isGone) setPlaceholders(0)
    })
    return () => {
      isGone = true
    }
    // The review is read again after verdicts, which must not load its images again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, mayOnlyLook])

  // Verdicts that could not be saved are not finished with. The results say so, and offer to save them again.
  const isResults = place.isResults || (state.isDone && !state.revisited && !mayOnlyLook)
  const undo = useCallback(() => {
    if (!flow.getState().canUndo) return
    flow.undo()
    if (place.isResults) leaveResults(true)
  }, [flow, place.isResults, leaveResults])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (isDialogOpen() || target.closest('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if (mayOnlyLook) {
        if (!isResults && (key === 'arrowright' || key === 'arrowleft')) flow.move(key === 'arrowright' ? 1 : -1)
        return
      }
      if (event.ctrlKey || event.metaKey) {
        if (key !== 'z' || event.shiftKey) return
        event.preventDefault()
        if (!event.repeat) undo()
      } else if (!event.altKey && !event.repeat) {
        const reason = REASONS[Number(key) - 1]
        const { asking } = flow.getState()
        if (KEYS[key] && !isResults) {
          event.preventDefault()
          flow.judge(KEYS[key])
        } else if (reason && canGiveReason(asking) && !place.isResults) {
          event.preventDefault()
          flow.giveReason(reason)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flow, undo, mayOnlyLook, isResults, place.isResults])

  const judgeAgain = async (itemKeys: string[]) => {
    const done = await flow.takeBack(itemKeys)
    if (done.length === 0) return
    leaveResults(place.isResults)
    if (!(await flow.bringBack(done))) toast.error('Your verdict was taken back, but the image could not be loaded. It comes back with the next images.')
  }

  const { stats, asking } = state
  const total = Math.max(session.total_items ?? 0, stats?.reviewed ?? 0)
  const isEmpty = state.isDone && (mayOnlyLook || total === 0)

  return (
    <Frame>
      <ReviewHeader
        session={session}
        stats={stats}
        total={total}
        mayPublish={mayPublish}
        isResults={isResults}
        isUnfinished={!state.isDone && !mayOnlyLook}
        onResults={() => place.openResults(best)}
        undo={mayOnlyLook ? undefined : { isPossible: state.canUndo, run: undo }}
      />
      {isEmpty && !place.isResults ? (
        <NoImages />
      ) : isResults ? (
        <ResultsView
          sessionId={sessionId}
          stats={stats}
          total={total}
          left={mayOnlyLook ? Math.max(0, total - (stats?.reviewed ?? 0)) : state.isLoading && state.queue.length === 0 ? null : state.remaining}
          thing="image"
          tab={place.tab ?? best}
          onTab={place.chooseTab}
          isSaving={state.pending > 0}
          onContinue={place.isResults && !state.isDone ? () => leaveResults() : undefined}
          onJudgeAgain={mayOnlyLook ? undefined : judgeAgain}
        >
          <SaveNotice state={state} onRetry={() => flow.retry()} className="mx-4 mb-4 sm:mx-6" />
          {!place.isResults && asking && canGiveReason(asking) && (
            <div className="border-t border-rule px-4 py-2 sm:px-6">
              <Reasons isLine asking={asking} isRevisited={false} onGive={(reason) => flow.giveReason(reason)} />
            </div>
          )}
        </ResultsView>
      ) : (
        <JudgeView sessionId={sessionId} flow={flow} state={state} mayOnlyLook={mayOnlyLook} placeholders={placeholders} />
      )}
      <UnsavedVerdicts sessionId={sessionId} flow={flow} />
    </Frame>
  )
}

/** An older server names no thumbnail, and has no lists by reason either. */
const canGiveReason = (asking: { item: { thumbnail_url?: string | null } } | null) => asking !== null && asking.item.thumbnail_url !== undefined

/** The last ones judged before this visit. Only where they are surely this person's own: they judged as many as were judged at all, and nobody said anything else about them. */
async function readEarlier(session: QCSession, remaining: number) {
  const { stats, total_items = 0 } = session
  if (!stats || stats.reviewed === 0 || total_items - remaining < stats.reviewed || stats.avg_agreement < 1) return []
  const read = (judged: number) => qcClient.listItems(session.id, VERDICT_ORDER, LAST_JUDGED, Math.max(0, judged - LAST_JUDGED))
  let page = await read(stats.reviewed)
  // The review can come from the cache, from before its last verdicts.
  if (page.total !== stats.reviewed) page = await read(page.total)
  if (!page.reasons) return []
  return page.items.flatMap((result) => {
    const item = itemOf(result)
    return item ? [{ item, vote: result.verdict === 'disputed' ? null : { verdict: result.verdict, tag: result.tag ?? null } }] : []
  })
}

function CropReview({ session, mayOnlyLook }: ReviewProps) {
  const sessionId = session.id
  const queryClient = useQueryClient()
  const [live, setLive] = useState<QCStats | null>(null)
  const stats = live ?? session.stats
  const place = useReviewPlace(sessionId)
  const best = bestTab(stats)
  const mayPublish = useMayPublish(session)
  /** Nothing is left for this person, as the grid found out. */
  const [isDone, setIsDone] = useState(false)
  // The counts of the review are everybody's. What is left for this person is only known from their own crops.
  const { data: crops, isLoading: isCounting } = useQuery({ ...cropCountQuery(sessionId), enabled: session.total_items !== 0 && (session.total_crops === undefined || (place.isResults && !isDone)) })
  const progress = progressOf({ ...session, stats }, crops?.total)
  const left = mayOnlyLook ? progress.left : isDone ? 0 : (crops?.left ?? null)
  /** Crops whose verdict was taken back and that have no new one yet, to be shown by themselves. */
  const [again, setAgain] = useState<string[]>([])

  const onStats = useCallback(
    (next: QCStats) => {
      setLive(next)
      invalidateReview(queryClient, sessionId, next)
    },
    [queryClient, sessionId]
  )
  const onJudged = useCallback(
    (itemKeys: string[], next: QCStats) => {
      setAgain((keys) => keys.filter((key) => !itemKeys.includes(key)))
      onStats(next)
    },
    [onStats]
  )
  const [outbox] = useState(() => {
    let last: QCStats | undefined
    return new VerdictOutbox({
      api: {
        save: () => Promise.reject(new Error('Crops are judged in the grid')),
        undo: (itemKey) => qcClient.undo(sessionId, itemKey).then((result) => result.stats),
      },
      onChange: () => undefined,
      onStats: (next) => {
        last = next
      },
      onFailed: sayFailed,
      // Once for all of them: the lists on screen are read again after it.
      onIdle: (overlapped) => {
        const say = (next = last) => next && onStats(next)
        // The last answer can miss one that ran beside it.
        if (overlapped) void qcClient.getSession(sessionId).then(({ stats: fresh }) => say(fresh), () => say())
        else say()
      },
    })
  })

  const judgeAgain = async (itemKeys: string[]) => {
    const isBack = await Promise.all(itemKeys.map((key) => outbox.withdraw(key)))
    const done = itemKeys.filter((_, index) => isBack[index])
    if (done.length === 0) return
    setAgain(done)
    setIsDone(false)
    place.leaveResults(place.isResults)
  }

  const { total } = progress
  return (
    <Frame>
      <ReviewHeader session={session} stats={stats} total={total} mayPublish={mayPublish} isResults={place.isResults || isDone} isUnfinished={left !== 0 && !mayOnlyLook} onResults={() => place.openResults(best)} />
      {session.total_items === 0 && !place.isResults ? (
        <NoImages />
      ) : place.isResults || isDone ? (
        <ResultsView
          sessionId={sessionId}
          stats={stats}
          total={total}
          left={left}
          thing="crop"
          tab={place.tab ?? best}
          onTab={place.chooseTab}
          isSaving={false}
          onContinue={place.isResults && !isDone && (mayOnlyLook || (!isCounting && left !== 0)) ? () => place.leaveResults() : undefined}
          onJudgeAgain={mayOnlyLook ? undefined : judgeAgain}
        />
      ) : (
        <ROITileGrid sessionId={sessionId} mayOnlyLook={mayOnlyLook} onJudged={onJudged} again={again} onDone={() => setIsDone(true)} />
      )}
    </Frame>
  )
}
