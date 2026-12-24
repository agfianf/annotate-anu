import { Preview } from '@/components/ui/Preview'
import type { ReviewState } from '@/lib/review-flow'
import { REASONS } from '@/lib/review-list'
import { cn } from '@/lib/utils'
import { smallOf } from './pictures'
import { VerdictTag } from './verdicts'

export const Key = ({ children, className }: { children: string | number; className?: string }) => (
  <kbd aria-hidden="true" className={cn('inline-grid h-[22px] min-w-[22px] place-items-center rounded-[5px] border border-gray-200 bg-gray-100 px-1 font-sans text-xs font-medium text-gray-600', className)}>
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
          'flex shrink-0 items-center rounded-[7px] border text-sm text-gray-900',
          isLine ? 'h-9 gap-2 px-3 text-[13px]' : 'h-[34px] w-full justify-between pl-[11px] pr-1.5',
          isGiven ? 'border-brand-500 bg-brand-50' : 'border-gray-200 bg-white hover:border-brand-300'
        )}
      >
        {reason}
        <Key className={cn(isLine && 'max-lg:hidden')}>{index + 1}</Key>
      </button>
    )
  })
  const picture = <Preview size="1x" strokeWidth={1} picture={smallOf(item)} className={cn('shrink-0 animate-none rounded ring-1 ring-gray-200', isLine ? 'h-9 w-12' : 'h-10 w-[54px]')} />

  if (isLine) {
    return (
      <section aria-label={`What needs work? ${which}`} className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        <span title={`${which}: ${item.filename}`} className="relative shrink-0">
          {picture}
        </span>
        <span className="shrink-0 px-1 text-[13px] font-semibold text-gray-900 max-sm:sr-only">What needs work?</span>
        {buttons}
      </section>
    )
  }
  return (
    <section aria-label={`What needs work? ${which}`} className="border-t border-gray-200 bg-gray-100 px-4 pb-3.5 pt-[13px] dark:bg-gray-50">
      <div className="mb-2.5 flex items-center gap-2.5">
        {picture}
        <div className="min-w-0">
          <p title={item.filename} className="truncate text-xs text-gray-600">
            {which}
          </p>
          {vote && <VerdictTag verdict={vote.verdict} />}
        </div>
      </div>
      <p className="mb-[7px] text-sm font-semibold text-gray-900">What needs work?</p>
      <div className="grid gap-1">{buttons}</div>
    </section>
  )
}
