import { memo, useRef } from 'react'
import { AlertTriangle, CheckCircle2, ThumbsDown, Users, Wrench } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { VERDICTS, type ListedVerdict, type QCItem } from '@/lib/qc-client'
import { LAST_JUDGED, type ReviewState } from '@/lib/review-flow'
import { cn } from '@/lib/utils'
import { smallOf } from './pictures'
import { useWidth } from './useWidth'

export const VERDICT_ICONS: Record<ListedVerdict, typeof Wrench> = { good: CheckCircle2, refine: Wrench, bad: ThumbsDown, disputed: Users }

const GAP = 5.5

interface FilmStripProps {
  state: ReviewState
  mayOnlyLook: boolean
  /** Room for the last ones judged before this visit, while they load. */
  placeholders: number
  isNarrow: boolean
  onShow: (itemKey: string) => void
}

/** The last few images that were judged, the one on screen and the next ones. */
export function FilmStrip({ state, mayOnlyLook, placeholders, isNarrow, onShow }: FilmStripProps) {
  const strip = useRef<HTMLOListElement>(null)
  const width = useWidth(strip)
  const count = Math.floor((width + GAP) / ((isNarrow ? 54 : 93) + GAP))
  const { queue, judged, current, position, failed } = state

  const before = Math.min(LAST_JUDGED, Math.floor(count / 2))
  const last = mayOnlyLook ? queue.slice(Math.max(0, position - before), position) : judged.slice(-before).map(({ item }) => item)
  const next = mayOnlyLook ? queue.slice(position) : queue
  const empty = mayOnlyLook ? 0 : Math.max(0, Math.min(before, placeholders) - last.length)
  const votes = new Map(judged.map(({ item, vote }) => [item.item_key, vote?.verdict]))

  return (
    <ol ref={strip} aria-label="Images of this review" style={{ gap: GAP }} className="flex h-[66px] shrink-0 max-lg:h-10">
      {Array.from({ length: empty }, (_, index) => (
        <li key={`empty-${index}`} className="w-[93px] shrink-0 rounded-[5px] bg-gray-300/50 max-lg:w-[54px]" />
      ))}
      {[...last, ...next.slice(0, Math.max(0, count - last.length - empty))].map((item) => (
        <Frame key={item.item_key} item={item} verdict={mayOnlyLook ? undefined : votes.get(item.item_key)} isUnsaved={failed.includes(item.item_key)} isCurrent={item === current} onShow={onShow} />
      ))}
    </ol>
  )
}

interface FrameProps {
  item: QCItem
  verdict: ListedVerdict | undefined
  isUnsaved: boolean
  isCurrent: boolean
  onShow: (itemKey: string) => void
}

const Frame = memo(function Frame({ item, verdict, isUnsaved, isCurrent, onShow }: FrameProps) {
  const Icon = isUnsaved ? AlertTriangle : verdict && VERDICT_ICONS[verdict]
  const said = isUnsaved ? 'not saved' : verdict && VERDICTS[verdict].label.toLowerCase()
  return (
    <li className="shrink-0">
      <button
        type="button"
        onClick={() => onShow(item.item_key)}
        aria-current={isCurrent || undefined}
        aria-label={said ? `${item.filename}, ${said}` : item.filename}
        title={said ? `${item.filename}, ${said}` : item.filename}
        className={cn('relative block h-full w-[93px] overflow-hidden rounded-[5px] max-lg:w-[54px]', isCurrent ? 'ring-3 ring-brand-500 dark:ring-brand-400' : 'ring-1 ring-gray-300 hover:ring-2 hover:ring-brand-400')}
      >
        {/* Nothing here may move while images are judged by key. */}
        <Preview size="1x" strokeWidth={1} picture={smallOf(item)} className="size-full animate-none" />
        {Icon && (
          <span aria-hidden="true" className={cn('absolute bottom-1 left-1 grid size-[21px] place-items-center rounded-full max-lg:bottom-0.5 max-lg:left-0.5 max-lg:size-4', isUnsaved ? 'bg-red-600 text-white' : verdict && VERDICTS[verdict].soft)}>
            <Icon className="size-[13px] max-lg:size-2.5" />
          </span>
        )}
      </button>
    </li>
  )
})
