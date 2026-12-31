/** What was judged: how many of each verdict, and the images or crops behind them in a gallery. */

import { useInfiniteQuery } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Choice } from '@/components/project-config/ListParts'
import { useDetailsCover } from '@/components/tasks/details-cover'
import { Button } from '@/components/ui/button'
import { CheckCircle2, RotateCcw } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { tabClass } from '@/components/ui/tab-class'
import { plural } from '@/lib/format'
import { calculateJustifiedLayout } from '@/lib/justified-layout'
import type { QCStats, VerdictItem } from '@/lib/qc-client'
import { countInTab, countOf, RESULT_TABS, verdictsOf, type ResultTab } from '@/lib/review-list'
import { reviewResultsQuery } from '@/lib/review-queries'
import { cn } from '@/lib/utils'
import { ResultTile } from './ResultTile'
import { useWidth } from './useWidth'
import { goodShare } from './share'
import { VerdictBar, VerdictDot } from './verdicts'

const GAP = 4

interface ResultsViewProps {
  sessionId: string
  stats: QCStats | undefined
  /** Null while it is not known. */
  total: number | null
  /** How many this person still has to judge. Null while it is not known. */
  left: number | null
  /** "image" or "crop". */
  thing: string
  tab: ResultTab
  onTab: (tab: ResultTab) => void
  /** Verdicts are still on their way, so the lists would not have them yet. */
  isSaving: boolean
  /** Back to judging, where something is left. */
  onContinue?: () => void
  /** Left out for people who may not judge. */
  onJudgeAgain?: (itemKeys: string[]) => Promise<void>
  /** Between the counts and the gallery. */
  children?: ReactNode
}

export function ResultsView({ sessionId, stats, total, left, thing, tab, onTab, isSaving, onContinue, onJudgeAgain, children }: ResultsViewProps) {
  // Kept as state, because the gallery inside can be there before this box is.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [reason, setReason] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [isLeaving, setIsLeaving] = useState(false)
  const verdicts = useMemo(() => verdictsOf(tab), [tab])
  const results = useInfiniteQuery({ ...reviewResultsQuery(sessionId, verdicts, reason), enabled: !isSaving })
  const { data } = results
  const reasons = data?.pages[0].reasons
  const items = useMemo(() => {
    // An image can move between two pages while they are read.
    const byKey = new Map(data?.pages.flatMap((page) => page.items).map((item) => [item.item_key, item]))
    return [...byKey.values()]
  }, [data])
  // Verdicts can be gone when the list was read again.
  const chosen = items.filter(({ item_key }) => selected.has(item_key)).map(({ item_key }) => item_key)

  const judged = stats?.reviewed ?? 0
  const needWork = countInTab(stats, 'needs')
  const things = plural(total ?? judged, thing)
  const isAllJudged = left === 0

  const startOver = () => {
    setSelected(new Set())
    scroller?.scrollTo({ top: 0 })
  }
  const chooseTab = (next: ResultTab) => {
    setReason('')
    startOver()
    onTab(next)
  }
  const chooseReason = (next: string) => {
    setReason(next)
    startOver()
  }
  const onSelect = useCallback((itemKey: string) => {
    setSelected((before) => {
      const next = new Set(before)
      if (!next.delete(itemKey)) next.add(itemKey)
      return next
    })
  }, [setSelected])
  const judgeAgain = async () => {
    setIsLeaving(true)
    try {
      await onJudgeAgain?.(chosen)
    } finally {
      setIsLeaving(false)
    }
  }

  return (
    <div ref={setScroller} data-scroller className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-white">
      <section aria-label="How it was judged" className="px-4 pb-4 pt-5 sm:px-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="type-finding text-gray-900">{judged === 0 ? 'Nothing is judged yet' : `${goodShare(countOf(stats, 'good'), judged)}% of the judged ${thing}s are good`}</h2>
            <p className="mt-0.5 text-sm text-gray-600">
              {[
                isAllJudged ? `All ${things} are judged` : total === null ? `${plural(judged, thing)} judged` : `${judged.toLocaleString()} of ${things} are judged`,
                needWork > 0 && `${needWork.toLocaleString()} of them need work`,
                // What is left for this person, where the numbers do not say it already
                !!left && left !== (total ?? judged) - judged && `${left.toLocaleString()} left to judge`,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
          </div>
          {onContinue && <Button onClick={onContinue}>{onJudgeAgain ? 'Continue' : 'Look at the images'}</Button>}
        </div>
        {judged > 0 && <VerdictBar stats={stats} total={total ?? judged} className="h-2.5 *:rounded-xs" />}
      </section>
      {children}

      <div className="sticky top-0 z-20 flex min-h-12 flex-wrap items-center gap-x-6 border-y border-rule bg-white px-4 sm:px-6">
        {/* The numbers of the bar above stand here, on the way to the images behind them. */}
        <div role="group" aria-label="Show" className="flex h-12 max-w-full gap-6 overflow-x-auto [scrollbar-width:none]">
          {RESULT_TABS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={id === tab} onClick={() => chooseTab(id)} className={tabClass(id === tab)}>
              {id !== 'needs' && <VerdictDot verdict={id} />}
              {label}
              <span className="type-figure text-gray-600">{countInTab(stats, id).toLocaleString()}</span>
            </button>
          ))}
        </div>
        {(!data || reasons) && (
          <Choice
            label="Filter by reason"
            value={reason}
            disabled={!reasons?.length && !reason}
            onChange={chooseReason}
            className="max-w-56 max-md:my-2 disabled:cursor-default disabled:text-gray-500 disabled:hover:border-(--control-line)"
          >
            <option value="">Any reason</option>
            {reason && !reasons?.some(({ tag }) => tag === reason) && <option value={reason}>{reason}</option>}
            {reasons?.map(({ tag, count }) => (
              <option key={tag} value={tag}>
                {tag}, {count.toLocaleString()}
              </option>
            ))}
          </Choice>
        )}
        {chosen.length > 0 && (
          <div className="ml-auto flex items-center gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:justify-end max-lg:border-t max-lg:border-rule max-lg:bg-white max-lg:px-4 max-lg:py-2">
            <span role="status" className="px-1.5 text-sm text-gray-900 max-lg:mr-auto">
              {chosen.length.toLocaleString()} selected
            </span>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={isLeaving}>
              Clear
            </Button>
            <Button variant="outline" size="sm" onClick={() => void judgeAgain()} isLoading={isLeaving} title="Take your verdicts back and judge them again">
              {!isLeaving && <RotateCcw />}
              Judge again
            </Button>
          </div>
        )}
      </div>

      <div className={cn('px-4 py-4 sm:px-6', chosen.length > 0 && 'max-lg:mb-16')}>
        {data ? (
          items.length === 0 ? (
            reason ? (
              <EmptyState
                title={`No ${thing} here has this reason`}
                action={
                  <Button variant="outline" onClick={() => chooseReason('')}>
                    Show any reason
                  </Button>
                }
              />
            ) : (
              <EmptyState icon={CheckCircle2} title={tab === 'needs' ? 'Nothing needs work' : 'Nothing in this list'} />
            )
          ) : (
            <Gallery
              key={`${tab} ${reason}`}
              place={`review-results-${sessionId}-${tab}-${reason}`}
              scroller={scroller}
              items={items}
              sessionId={sessionId}
              selected={selected}
              onSelect={onJudgeAgain && onSelect}
              hasMore={results.hasNextPage}
              isLoadingMore={results.isFetchingNextPage}
              moreError={results.isFetchNextPageError ? results.error : null}
              onMore={results.fetchNextPage}
              onReload={results.refetch}
            />
          )
        ) : results.error ? (
          <ErrorState title="Could not load the list" error={results.error} onRetry={() => void results.refetch()} isRetrying={results.isFetching} />
        ) : (
          <GallerySkeleton />
        )}
      </div>
    </div>
  )
}

const ratioOf = ({ crop_url, picture }: VerdictItem) => {
  if (crop_url) return 1
  const ratio = picture?.width && picture.height ? picture.width / picture.height : 4 / 3
  // A very wide or very tall image is cut, so that it leaves room for the others.
  return Math.min(3, Math.max(0.5, ratio))
}

interface GalleryProps {
  /** Under this name the place in the list is kept while an image is open in Annotation. */
  place: string
  scroller: HTMLElement | null
  items: VerdictItem[]
  sessionId: string
  selected: ReadonlySet<string>
  onSelect?: (itemKey: string) => void
  hasMore: boolean
  isLoadingMore: boolean
  moreError: unknown
  onMore: () => unknown
  onReload: () => unknown
}

/** Rows of images with the same height, as on the Explore page. Only the rows in sight exist. */
function Gallery({ place, scroller, items, sessionId, selected, onSelect, hasMore, isLoadingMore, moreError, onMore, onReload }: GalleryProps) {
  const list = useRef<HTMLUListElement>(null)
  const width = useWidth(list)
  const isNarrow = useDetailsCover()
  const [top, setTop] = useState(0)
  const rowHeight = isNarrow ? 150 : 225

  const rows = useMemo(() => {
    if (width === 0) return []
    const byKey = new Map(items.map((item) => [item.item_key, item]))
    const images = items.map((item) => ({ id: item.item_key, width: 0, height: 0, aspectRatio: ratioOf(item) }))
    return calculateJustifiedLayout(images, { containerWidth: width, targetRowHeight: rowHeight, spacing: GAP }).rows.map((row) => ({
      height: Math.round(row.height),
      tiles: row.images.map((id) => {
        const item = byKey.get(id)!
        return { item, width: row.height * ratioOf(item) }
      }),
    }))
  }, [items, width, rowHeight])

  // What is above the gallery scrolls with it, and can change its height.
  useLayoutEffect(() => {
    if (!scroller) return
    const measure = () => setTop(list.current?.offsetTop ?? 0)
    measure()
    const observer = new ResizeObserver(measure)
    for (const part of scroller.children) observer.observe(part)
    return () => observer.disconnect()
  }, [scroller])

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: (index) => rows[index].height + GAP,
    scrollMargin: top,
    overscan: 3,
  })
  useLayoutEffect(() => virtualizer.measure(), [rows, virtualizer])

  const visible = virtualizer.getVirtualItems()
  const last = visible.at(-1)?.index ?? -1
  useEffect(() => {
    if (last >= rows.length - 4 && rows.length > 0 && hasMore && !isLoadingMore && !moreError) onMore()
  }, [last, rows.length, hasMore, isLoadingMore, moreError, onMore])

  // Back from Annotation: to the place where the image was opened.
  const isLaidOut = rows.length > 0 && top > 0
  useLayoutEffect(() => {
    if (!isLaidOut) return
    const saved = sessionStorage.getItem(place)
    if (saved === null) return
    sessionStorage.removeItem(place)
    scroller?.scrollTo({ top: Number(saved) })
  }, [isLaidOut, place, scroller])
  const onOpen = useCallback(() => sessionStorage.setItem(place, String(scroller?.scrollTop ?? 0)), [place, scroller])

  // Links to crops run out. Reading the list again makes new ones, once, so that a crop that is really gone does not do it for ever.
  const hasReloaded = useRef(false)
  const onCropError = useCallback(() => {
    if (hasReloaded.current) return
    hasReloaded.current = true
    onReload()
  }, [onReload])

  return (
    <>
      <ul ref={list} aria-label="Results" className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {visible.map(({ index, start }) => (
          <li key={index} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start - top}px)` }}>
            <ul className="flex" style={{ gap: GAP }}>
              {rows[index]?.tiles.map(({ item, width: tileWidth }) => (
                <ResultTile
                  key={item.item_key}
                  item={item}
                  sessionId={sessionId}
                  width={tileWidth}
                  height={rows[index].height}
                  isSelected={selected.has(item.item_key)}
                  onSelect={onSelect}
                  onOpen={onOpen}
                  onCropError={onCropError}
                />
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {moreError ? (
        <ErrorState title="Could not load more" error={moreError} onRetry={() => onMore()} isRetrying={isLoadingMore} className="py-6" />
      ) : (
        hasMore && <span role="status" aria-label="Loading more" className="skeleton block" style={{ height: rowHeight }} />
      )}
    </>
  )
}

function GallerySkeleton() {
  return (
    <div role="status" aria-label="Loading the list" className="flex flex-wrap gap-1">
      {Array.from({ length: 12 }, (_, index) => (
        <span key={index} className="skeleton h-[219px] min-w-[23%] flex-1 max-lg:h-[150px] max-sm:min-w-[45%]" />
      ))}
    </div>
  )
}
