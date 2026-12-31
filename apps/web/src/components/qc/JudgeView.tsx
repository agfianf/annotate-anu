/** Judging image after image: the image, the film strip, what is on the image and the verdicts. */

import { Link } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronDown } from '@/components/ui/icons'
import { Count } from '@/components/ui/ListGroup'
import { ErrorState } from '@/components/ui/PageState'
import { SoftTag } from '@/components/ui/SoftTag'
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton'
import { useDetailsCover } from '@/components/tasks/details-cover'
import { isDoubleClick, type Click } from '@/lib/double-click'
import { VERDICTS, type QCItem, type Verdict } from '@/lib/qc-client'
import type { ReviewFlow, ReviewState } from '@/lib/review-flow'
import { labelsOn } from '@/lib/review-list'
import { cn } from '@/lib/utils'
import { FilmStrip } from './FilmStrip'
import { InstanceQCViewer } from './InstanceQCViewer'
import { LookOnlyNote, LookOnlyPager } from './LookOnly'
import { Key, Reasons } from './Reasons'
import { SaveNotice } from './SaveNotice'
import { VerdictTag } from './verdicts'

const BUTTONS: { verdict: Verdict; key: string }[] = [
  { verdict: 'bad', key: 'A' },
  { verdict: 'refine', key: 'S' },
  { verdict: 'good', key: 'D' },
]
const EDGE: Record<Verdict, string> = { good: 'border-success-500', refine: 'border-amber-500', bad: 'border-[#e7000b]' }
/** So many of the next images are kept ready. */
const AHEAD = 3
const NOTHING: ReadonlySet<string> = new Set()

/** Two columns on a wide window. On a narrow one the image comes first and the verdicts stay at the lower edge. */
export const COLUMNS = 'grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto_auto] lg:grid-cols-[minmax(0,1fr)_272px] lg:grid-rows-[minmax(0,1fr)_auto]'
export const STAGE = 'bg-band dark:bg-gray-950 lg:row-span-2'

/** A key that is held presses its button only once. */
const ignoreHeldKey = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
}

interface JudgeViewProps {
  sessionId: string
  flow: ReviewFlow
  state: ReviewState
  mayOnlyLook: boolean
  placeholders: number
}

export function JudgeView({ sessionId, flow, state, mayOnlyLook, placeholders }: JudgeViewProps) {
  const { current, queue, judged, position, revisited, asking } = state
  const isNarrow = useDetailsCover()
  const [hidden, setHidden] = useState(NOTHING)
  const [ready, setReady] = useState(NOTHING)
  const onReady = useCallback((itemKey: string) => setReady((before) => (before.has(itemKey) ? before : new Set(before).add(itemKey))), [])
  const lastClick = useRef<Click | null>(null)
  const onShow = useCallback((itemKey: string) => flow.show(itemKey), [flow])

  if (!current) {
    return state.loadError ? (
      <ErrorState title="Could not load the images" error={state.loadError} onRetry={() => void flow.load()} />
    ) : (
      <JudgeSkeleton />
    )
  }

  // The one before stays ready as well, for undo.
  const near = mayOnlyLook ? queue.slice(position + 1, position + 1 + AHEAD) : queue.slice(0, AHEAD + 1).filter((item) => item !== current).slice(0, AHEAD)
  const before = mayOnlyLook ? queue[position - 1] : judged.filter(({ item }) => item !== current).at(-1)?.item
  const layers = [current, ...near, ...(before && !near.includes(before) ? [before] : [])]
  // An older server names no thumbnail, and has no lists by reason either.
  const canGiveReasons = !mayOnlyLook && current.thumbnail_url !== undefined

  // The next image is there at once, so the second half of a double click would judge it unseen.
  const onVerdict = (verdict: Verdict, event: MouseEvent) => {
    const click = { target: verdict, time: event.timeStamp }
    if (isDoubleClick(lastClick.current, click, event.detail)) return
    lastClick.current = click
    flow.judge(verdict)
  }

  const toggle = (label: string) =>
    setHidden((labels) => {
      const next = new Set(labels)
      if (!next.delete(label)) next.add(label)
      return next
    })

  return (
    <div className={COLUMNS}>
      <section aria-label="The image to judge" className={cn(STAGE, 'flex min-h-0 flex-col')}>
        <div className="relative m-2 min-h-0 flex-1">
          {layers.map((item, index) => (
            <InstanceQCViewer
              key={item.item_key}
              item={item}
              isShown={index === 0}
              mayLoad={layers.slice(0, index).every(({ item_key }) => ready.has(item_key))}
              hidden={hidden}
              onReady={onReady}
            />
          ))}
          <SaveNotice state={state} onRetry={() => flow.retry()} className="absolute bottom-2 left-1/2 -translate-x-1/2" />
        </div>
        <div className="shrink-0 border-t border-rule bg-white p-2">
          <FilmStrip state={state} mayOnlyLook={mayOnlyLook} placeholders={placeholders} isNarrow={isNarrow} onShow={onShow} />
        </div>
      </section>

      <OnImage sessionId={sessionId} item={current} hidden={hidden} onToggle={toggle} onShowAll={() => setHidden(NOTHING)}>
        {revisited && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
            Judged already
            {revisited.vote && <VerdictTag verdict={revisited.vote.verdict} reason={revisited.vote.tag} />}
            <button type="button" onClick={() => flow.goOn()} className="font-medium text-brand-700 hover:underline">
              Back to the next image
            </button>
          </div>
        )}
      </OnImage>

      <div className="min-w-0 bg-white lg:border-l lg:border-rule">
        {mayOnlyLook ? (
          <div className="grid gap-2.5 border-t border-rule px-4 py-3">
            <LookOnlyPager position={position} count={queue.length} hasMore={(state.remaining ?? 0) > queue.length} onMove={(by) => flow.move(by)} />
            <LookOnlyNote />
          </div>
        ) : (
          <>
            {canGiveReasons &&
              (isNarrow ? (
                // Always there, so that the image keeps its size when a reason can be given.
                <div className="flex h-[52px] items-center border-t border-rule px-4">
                  {asking ? <Reasons isLine asking={asking} isRevisited={revisited !== null} onGive={(reason) => flow.giveReason(reason)} /> : <p className="text-xs text-gray-600">After Refine or Bad you can say here what needs work.</p>}
                </div>
              ) : (
                asking && <Reasons asking={asking} isRevisited={revisited !== null} onGive={(reason) => flow.giveReason(reason)} />
              ))}
            <div role="group" aria-label="Your verdict" className="grid grid-cols-3 divide-x divide-rule border-t border-rule max-lg:pb-[env(safe-area-inset-bottom)]">
              {BUTTONS.map(({ verdict, key }) => (
                <button
                  key={verdict}
                  type="button"
                  onClick={(event) => onVerdict(verdict, event)}
                  onKeyDown={ignoreHeldKey}
                  aria-keyshortcuts={key}
                  aria-pressed={revisited ? revisited.vote?.verdict === verdict : undefined}
                  className="group relative flex h-24 flex-col items-center justify-center gap-2.5 text-sm font-semibold text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-4 active:bg-brand-50 aria-pressed:bg-brand-50 max-lg:h-14"
                >
                  {/* The one that was given has its colour all around. */}
                  <span aria-hidden="true" className={cn('pointer-events-none absolute inset-0 border-t-2 group-aria-pressed:border-[3px]', EDGE[verdict])} />
                  {VERDICTS[verdict].label}
                  <Key className="max-lg:hidden">{key}</Key>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

interface OnImageProps {
  sessionId: string
  item: QCItem
  hidden: ReadonlySet<string>
  onToggle: (label: string) => void
  onShowAll: () => void
  children: React.ReactNode
}

/** The name of the image and its objects by label. On a narrow window the labels are folded away. */
function OnImage({ sessionId, item, hidden, onToggle, onShowAll, children }: OnImageProps) {
  const [isOpen, setIsOpen] = useState(false)
  const labels = useMemo(() => labelsOn(item), [item])
  const isAnyHidden = labels.some(({ key }) => hidden.has(key))
  const count = `${item.shapes.length.toLocaleString()}${item.isPartial ? '+' : ''}`
  return (
    <section aria-label="This image" className="flex min-h-0 min-w-0 flex-col bg-white max-lg:max-h-[45dvh] max-lg:border-t lg:border-l border-rule">
      <div className="shrink-0 px-4 pb-3 pt-3.5 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:py-2">
        <h2 title={item.filename} className="type-name truncate text-gray-900 max-lg:flex-1">
          {item.filename}
        </h2>
        {item.annotated_by && (
          <p title={item.annotated_by} className="truncate text-xs leading-4 text-gray-600 max-lg:hidden">
            Annotated by {item.annotated_by}
          </p>
        )}
        {item.job_id !== null && (
          <Link
            to="/annotation"
            // `from` and `session` tell the annotation page's back arrow where to return to.
            search={{ jobId: String(item.job_id), imageId: item.image_id, from: 'qc', session: sessionId }}
            className="inline-block text-sm font-medium text-brand-700 hover:underline lg:mt-2"
          >
            Open<span className="max-lg:sr-only"> in Annotation</span>
          </Link>
        )}
        <button type="button" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen} className="flex h-7 items-center gap-1.5 text-xs font-medium text-gray-900 lg:hidden">
          <Count>{count}</Count>
          Objects
          <ChevronDown className={cn('size-3.5 text-gray-600', isOpen && 'rotate-180')} />
        </button>
        <div className="max-lg:w-full">{children}</div>
      </div>
      <div className={cn('flex min-h-0 flex-1 flex-col', !isOpen && 'max-lg:hidden')}>
        <h3 className="flex h-10 shrink-0 items-center gap-2 border-y border-rule bg-band pl-4 pr-2.5 text-gray-600">
          <span className="type-column">On this image</span>
          {isAnyHidden && (
            <Button variant="ghost" size="sm" className="h-8 px-2 text-brand-700" onClick={onShowAll}>
              Show all
            </Button>
          )}
          {/* Above the numbers of the labels */}
          <span className="ml-auto mr-8 leading-none">
            <Count>{count}</Count>
          </span>
        </h3>
        <ul className="min-h-0 overflow-y-auto">
          {labels.map(({ key, name, color, count: objects }) => {
            const isHidden = hidden.has(key)
            return (
              <li key={key} className="flex h-10 items-center gap-1.5 border-b border-rule pl-4 pr-2.5">
                <SoftTag name={name} color={color} title={name} className={cn('min-w-0', isHidden && 'opacity-50')} />
                <span className="type-figure ml-auto text-gray-900">{objects.toLocaleString()}</span>
                <VisibilityToggleButton size="md" isVisible={!isHidden} onToggle={() => onToggle(key)} visibleTitle={`Hide ${name}`} hiddenTitle={`Show ${name}`} />
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/** The page before the first images are there, with everything in its place. */
export function JudgeSkeleton() {
  return (
    <div className={COLUMNS} role="status" aria-label="Loading the review">
      <div className={cn(STAGE, 'flex min-h-0 flex-col')}>
        <span className="skeleton m-2 min-h-0 flex-1" />
        <span className="flex gap-1 overflow-hidden border-t border-rule bg-white p-2">
          {Array.from({ length: 12 }, (_, index) => (
            <span key={index} className="skeleton h-[66px] w-[93px] shrink-0 max-lg:h-10 max-lg:w-[54px]" />
          ))}
        </span>
      </div>
      <div className="border-rule bg-white px-4 py-3.5 max-lg:border-t max-lg:py-2 lg:border-l">
        <span className="skeleton block h-5 w-36" />
        <span className="skeleton mt-2 block h-3 w-28 max-lg:hidden" />
      </div>
      <div className="border-rule bg-white lg:border-l">
        <div className="h-[52px] border-t border-rule lg:hidden" />
        <div className="grid h-24 grid-cols-3 divide-x divide-rule border-t border-rule max-lg:h-14">
          {BUTTONS.map(({ verdict }) => (
            <span key={verdict} className="flex items-center justify-center">
              <span className="skeleton h-4 w-12" />
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
