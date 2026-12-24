/** What was judged: how many of each verdict, and the images or crops behind them in a gallery. */

import { useInfiniteQuery } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Choice } from '@/components/project-config/ListParts'
import { useDetailsCover } from '@/components/tasks/details-cover'
import { Button } from '@/components/ui/button'
import { CheckCircle2, RotateCcw } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { plural } from '@/lib/format'
import { calculateJustifiedLayout } from '@/lib/justified-layout'
import { VERDICTS, type QCStats, type VerdictItem } from '@/lib/qc-client'
import { countInTab, countOf, RESULT_TABS, VERDICT_ORDER, verdictsOf, type ResultTab } from '@/lib/review-list'
import { reviewResultsQuery } from '@/lib/review-queries'
import { cn } from '@/lib/utils'
import { ResultTile } from './ResultTile'
import { useWidth } from './useWidth'
import { VerdictBar, VerdictDot } from './verdicts'

const GAP = 6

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
    <div ref={setScroller} data-scroller className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-canvas p-2">
      <section aria-label="How it was judged" className="rounded-xl border border-gray-200 bg-white px-5 pb-[18px] pt-4 max-sm:px-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold leading-6 tabular-nums text-gray-900">
            {isAllJudged ? `All ${things} are judged` : total === null ? `${plural(judged, thing)} judged` : `${judged.toLocaleString()} of ${things} are judged`}
          </h2>
          <span className="text-sm tabular-nums text-gray-600">
            {[needWork > 0 ? `${needWork.toLocaleString()} of them need work` : judged > 0 ? 'None of them needs work' : '', left ? `${left.toLocaleString()} left to judge` : ''].filter(Boolean).join(', ')}
          </span>
          {onContinue && (
            <Button size="sm" className="ml-auto" onClick={onContinue}>
              {onJudgeAgain ? 'Continue' : 'Look at the images'}
            </Button>
          )}
        </div>
        <VerdictBar stats={stats} total={total ?? judged} className="h-2.5 rounded-[3px]" />
        <ul className="mt-[11px] flex flex-wrap gap-x-[22px] gap-y-1.5">
          {VERDICT_ORDER.map((verdict) => (
            <li key={verdict} className="flex items-center gap-[7px] text-sm tabular-nums text-gray-900">
              <VerdictDot verdict={verdict} />
              {VERDICTS[verdict].label} <b className="font-semibold">{countOf(stats, verdict).toLocaleString()}</b>
            </li>
          ))}
        </ul>
      </section>
      {children}

      <div className="sticky -top-2 z-20 mt-1.5 flex min-h-[52px] flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-[7px]">
        <div role="group" aria-label="Show" className="flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-tint/5 p-[3px] [scrollbar-width:none] dark:bg-canvas">
          {RESULT_TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === tab}
              onClick={() => chooseTab(id)}
              className={cn(
                'flex h-8 shrink-0 items-center gap-[7px] rounded-md px-3 text-[13px] font-medium transition-colors focus-visible:-outline-offset-2 max-sm:px-2',
                id === tab ? 'bg-white text-brand-700 shadow-sm dark:bg-gray-200' : 'text-gray-600 hover:bg-white/60 hover:text-gray-900'
              )}
            >
              {label}
              <span className="text-xs tabular-nums">{countInTab(stats, id).toLocaleString()}</span>
            </button>
          ))}
        </div>
        {(!data || reasons) && (
          <Choice
            label="Filter by reason"
            value={reason}
            disabled={!reasons?.length && !reason}
            onChange={chooseReason}
            className="max-w-56 disabled:cursor-default disabled:text-gray-500 disabled:hover:border-gray-300"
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
        {chosen.length > 0 ? (
          <div className="ml-auto flex items-center gap-1.5 max-lg:fixed max-lg:inset-x-2 max-lg:bottom-2 max-lg:z-30 max-lg:justify-end max-lg:rounded-xl max-lg:border max-lg:border-gray-200 max-lg:bg-white max-lg:p-2 max-lg:shadow-xl">
            <span role="status" className="px-1.5 text-sm font-medium tabular-nums text-gray-900 max-lg:mr-auto">
              {chosen.length.toLocaleString()} selected
            </span>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={isLeaving}>
              Clear
            </Button>
            <Button size="sm" onClick={() => void judgeAgain()} isLoading={isLeaving} title="Take your verdicts back and judge them again">
              {!isLeaving && <RotateCcw />}
              Judge again
            </Button>
          </div>
        ) : (
          <p className="ml-auto pr-2 text-xs text-gray-600 max-xl:hidden [@media(hover:none)]:hidden">
            {onJudgeAgain ? 'Click the top half to select, the lower half to open' : 'Click an image to open it in Annotation'}
          </p>
        )}
      </div>

      <div className={cn('mt-1.5 rounded-xl border border-gray-200 bg-white p-2.5 max-sm:p-1.5', chosen.length > 0 && 'max-lg:mb-16')}>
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
    <div role="status" aria-label="Loading the list" className="flex flex-wrap gap-1.5">
      {Array.from({ length: 12 }, (_, index) => (
        <span key={index} className="skeleton h-[219px] min-w-[23%] flex-1 rounded-[5px] max-lg:h-[150px] max-sm:min-w-[45%]" />
      ))}
    </div>
  )
}
