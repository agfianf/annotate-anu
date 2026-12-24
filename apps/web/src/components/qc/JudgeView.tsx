/** Judging image after image: the image, the film strip, what is on the image and the verdicts. */

import { Link } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronDown, Edit2 } from '@/components/ui/icons'
import { CountBadge } from '@/components/ui/ListGroup'
import { ErrorState } from '@/components/ui/PageState'
import { SoftTag } from '@/components/ui/SoftTag'
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton'
import { useDetailsCover } from '@/components/tasks/details-cover'
import { isDoubleClick, type Click } from '@/lib/double-click'
import { VERDICTS, type QCItem, type Verdict } from '@/lib/qc-client'
import type { ReviewFlow, ReviewState } from '@/lib/review-flow'
import { labelsOn } from '@/lib/review-list'
import { cn } from '@/lib/utils'
import { FilmStrip, VERDICT_ICONS } from './FilmStrip'
import { InstanceQCViewer } from './InstanceQCViewer'
import { LookOnlyNote, LookOnlyPager } from './LookOnly'
import { Reasons } from './Reasons'
import { SaveNotice } from './SaveNotice'
import { VerdictTag } from './verdicts'

const BUTTONS: { verdict: Verdict; key: string }[] = [
  { verdict: 'bad', key: 'A' },
  { verdict: 'refine', key: 'S' },
  { verdict: 'good', key: 'D' },
]
/** So many of the next images are kept ready. */
const AHEAD = 3
const NOTHING: ReadonlySet<string> = new Set()

/** Two columns on a wide window. On a narrow one the image comes first and the verdicts stay at the lower edge. */
export const COLUMNS = 'grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto_auto] lg:grid-cols-[minmax(0,1fr)_272px] lg:grid-rows-[minmax(0,1fr)_auto]'
export const STAGE = 'bg-gray-200 dark:bg-gray-950 lg:row-span-2'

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
      <section aria-label="The image to judge" className={cn(STAGE, 'flex min-h-0 flex-col gap-2 p-2 lg:gap-[26px]')}>
        <div className="relative min-h-0 flex-1">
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
        <FilmStrip state={state} mayOnlyLook={mayOnlyLook} placeholders={placeholders} isNarrow={isNarrow} onShow={onShow} />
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

      <div className="min-w-0 bg-white lg:border-l lg:border-gray-200">
        {mayOnlyLook ? (
          <div className="grid gap-2.5 border-t border-gray-200 px-4 py-3">
            <LookOnlyPager position={position} count={queue.length} hasMore={(state.remaining ?? 0) > queue.length} onMove={(by) => flow.move(by)} />
            <LookOnlyNote />
          </div>
        ) : (
          <>
            {canGiveReasons &&
              (isNarrow ? (
                // Always there, so that the image keeps its size when a reason can be given.
                <div className="flex h-[52px] items-center border-t border-gray-200 bg-gray-100 px-3">
                  {asking ? <Reasons isLine asking={asking} isRevisited={revisited !== null} onGive={(reason) => flow.giveReason(reason)} /> : <p className="text-xs text-gray-600">After Refine or Bad you can say here what needs work.</p>}
                </div>
              ) : (
                asking && <Reasons asking={asking} isRevisited={revisited !== null} onGive={(reason) => flow.giveReason(reason)} />
              ))}
            <div role="group" aria-label="Your verdict" className="grid grid-cols-3 gap-1.5 border-t border-gray-200 px-4 pb-4 pt-3 max-lg:px-3 max-lg:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {BUTTONS.map(({ verdict, key }) => {
                const Icon = VERDICT_ICONS[verdict]
                return (
                  <button
                    key={verdict}
                    type="button"
                    onClick={(event) => onVerdict(verdict, event)}
                    onKeyDown={ignoreHeldKey}
                    aria-keyshortcuts={key}
                    aria-pressed={revisited ? revisited.vote?.verdict === verdict : undefined}
                    className={cn(
                      'flex h-[104px] flex-col items-center justify-center gap-[7px] rounded-[9px] text-sm font-semibold hover:brightness-95 aria-pressed:ring-2 aria-pressed:ring-current dark:hover:brightness-125 max-lg:h-14 max-lg:flex-row',
                      VERDICTS[verdict].soft
                    )}
                  >
                    <Icon className="size-5" />
                    {VERDICTS[verdict].label}
                    <kbd aria-hidden="true" className="grid size-[26px] place-items-center rounded-md bg-white/70 font-sans text-[13px] font-semibold dark:bg-tint/10 max-lg:hidden">
                      {key}
                    </kbd>
                  </button>
                )
              })}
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
    <section aria-label="This image" className="flex min-h-0 min-w-0 flex-col bg-white max-lg:max-h-[45dvh] max-lg:border-t lg:border-l border-gray-200">
      <div className="shrink-0 px-4 pb-3 pt-3.5 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:px-3 max-lg:py-2">
        <h2 title={item.filename} className="truncate text-sm font-semibold leading-5 text-gray-900 max-lg:flex-1">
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
            className="inline-flex items-center gap-[5px] text-xs font-medium text-brand-700 hover:underline lg:mt-2"
          >
            <Edit2 className="size-3.5" />
            <span>
              Open<span className="max-lg:sr-only"> in Annotation</span>
            </span>
          </Link>
        )}
        <button type="button" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen} className="flex h-7 items-center gap-1.5 text-xs font-medium text-gray-900 lg:hidden">
          <CountBadge>{count}</CountBadge>
          Objects
          <ChevronDown className={cn('size-3.5 text-gray-600', isOpen && 'rotate-180')} />
        </button>
        <div className="max-lg:w-full">{children}</div>
      </div>
      <div className={cn('flex min-h-0 flex-1 flex-col', !isOpen && 'max-lg:hidden')}>
        <h3 className="flex h-8 shrink-0 items-center gap-2 border-y border-gray-200 bg-gray-100 pl-4 pr-2.5 text-[13px] font-semibold text-gray-900">
          On this image
          <CountBadge>{count}</CountBadge>
          {isAnyHidden && (
            <Button variant="ghost" size="sm" className="ml-auto h-6 px-1.5 text-xs text-brand-700" onClick={onShowAll}>
              Show all
            </Button>
          )}
        </h3>
        <ul className="min-h-0 overflow-y-auto">
          {labels.map(({ key, name, color, count: objects }) => {
            const isHidden = hidden.has(key)
            return (
              <li key={key} className="flex h-10 items-center gap-1.5 border-b border-gray-200 pl-4 pr-2.5">
                <SoftTag name={name} color={color} title={name} className={cn('min-w-0', isHidden && 'opacity-50')} />
                <span className="ml-auto text-sm font-medium tabular-nums text-gray-900">{objects.toLocaleString()}</span>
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
      <div className={cn(STAGE, 'flex min-h-0 flex-col gap-2 p-2 lg:gap-[26px]')}>
        <span className="skeleton min-h-0 flex-1" />
        <span className="flex h-[66px] gap-[5.5px] overflow-hidden max-lg:h-10">
          {Array.from({ length: 12 }, (_, index) => (
            <span key={index} className="skeleton h-full w-[93px] shrink-0 rounded-[5px] max-lg:w-[54px]" />
          ))}
        </span>
      </div>
      <div className="border-gray-200 bg-white px-4 py-3.5 max-lg:border-t max-lg:px-3 max-lg:py-2 lg:border-l">
        <span className="skeleton block h-5 w-36" />
        <span className="skeleton mt-2 block h-3 w-28 max-lg:hidden" />
      </div>
      <div className="border-gray-200 bg-white lg:border-l">
        <div className="h-[52px] border-t border-gray-200 bg-gray-100 lg:hidden" />
        <div className="grid grid-cols-3 gap-1.5 border-t border-gray-200 px-4 pb-4 pt-3 max-lg:px-3 max-lg:pb-3">
          {BUTTONS.map(({ verdict }) => (
            <span key={verdict} className="skeleton h-[104px] rounded-[9px] max-lg:h-14" />
          ))}
        </div>
      </div>
    </div>
  )
}
