import { Preview } from '@/components/ui/Preview'
import type { ReviewState } from '@/lib/review-flow'
import { REASONS } from '@/lib/review-list'
import { cn } from '@/lib/utils'
import { smallOf } from './pictures'
import { VerdictTag } from './verdicts'

/** The key that does the same as a button. */
export const Key = ({ children, className }: { children: string | number; className?: string }) => (
  <kbd aria-hidden="true" className={cn('type-figure inline-grid size-5 shrink-0 place-items-center rounded-xs border border-(--control-line) text-gray-600', className)}>
    {children}
  </kbd>
)

interface ReasonsProps {
  asking: NonNullable<ReviewState['asking']>
  isRevisited: boolean
  /** All in one line, for narrow windows and above the results. */
  isLine?: boolean
  onGive: (reason: string) => void
}

const whichImage = (ago: number, isRevisited: boolean) => (isRevisited ? 'This image' : ago === 0 ? 'Last image' : `${ago + 1} images ago`)

/** Asks what needs work on the image that was judged last. Nobody has to answer. */
export function Reasons({ asking, isRevisited, isLine, onGive }: ReasonsProps) {
  const { item, vote, ago } = asking
  const which = whichImage(ago, isRevisited)
  const buttons = REASONS.map((reason, index) => {
    const isGiven = vote?.tag === reason
    return (
      <button
        key={reason}
        type="button"
        aria-pressed={isGiven}
        aria-keyshortcuts={String(index + 1)}
        onClick={() => onGive(reason)}
        className={cn(
          'flex shrink-0 items-center text-sm text-gray-900 transition-colors focus-visible:-outline-offset-2',
          isLine ? 'h-9 gap-2 rounded-xs border px-3' : 'h-10 w-full justify-between border-t border-rule px-4',
          isGiven ? cn('bg-brand-50', isLine && 'border-brand-500') : cn('bg-white hover:bg-band', isLine && 'border-(--control-line)')
        )}
      >
        {reason}
        <Key className={cn(isLine && 'max-lg:hidden')}>{index + 1}</Key>
      </button>
    )
  })
  const picture = <Preview size="1x" strokeWidth={1} picture={smallOf(item)} className={cn('shrink-0 animate-none rounded-xs', isLine ? 'h-9 w-12' : 'h-10 w-[54px]')} />

  if (isLine) {
    return (
      <section aria-label={`What needs work? ${which}`} className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        <span title={`${which}: ${item.filename}`} className="relative shrink-0">
          {picture}
        </span>
        <span className="shrink-0 px-1 type-name text-gray-900 max-sm:sr-only">What needs work?</span>
        {buttons}
      </section>
    )
  }
  return (
    <section aria-label={`What needs work? ${which}`} className="border-t border-rule">
      <div className="flex items-center gap-3 px-4 py-3">
        {picture}
        <div className="min-w-0">
          <p className="type-name text-gray-900">What needs work?</p>
          <p title={item.filename} className="flex min-w-0 items-center gap-2 text-xs text-gray-600">
            <span className="truncate">{which}</span>
            {vote && <VerdictTag verdict={vote.verdict} />}
          </p>
        </div>
      </div>
      {buttons}
    </section>
  )
}
