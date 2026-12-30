import { ChevronRight } from '@/components/ui/icons'
import { plural } from '@/lib/plural'

interface JobProgressProps {
  annotated: number
  total: number
  /** Images on which a model suggests something. */
  withSuggestions: number
  onNextEmpty: () => void
  onNextSuggested: () => void
}

const link = 'flex items-center gap-0.5 rounded px-1.5 py-0.5 text-gray-700 hover:bg-gray-100 hover:text-gray-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand-600'

/** How far the images are, as it is on the page now, with the ways to those that still need work. */
export function JobProgress({ annotated, total, withSuggestions, onNextEmpty, onNextSuggested }: JobProgressProps) {
  const percent = total > 0 ? Math.floor(annotated / total * 100) : 0
  return (
    <div className="flex items-center gap-2 text-xs">
      {withSuggestions > 0 && (
        <button type="button" onClick={onNextSuggested} className={`${link} max-lg:hidden`} title="Next image with open suggestions (Shift + A)">
          {plural(withSuggestions, 'image')} with suggestions<ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}
      {annotated < total && (
        <button type="button" onClick={onNextEmpty} className={`${link} max-md:hidden`} title="Next image without annotations (Shift + F)">
          Next empty<ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}
      <div role="progressbar" aria-label="Images with annotations" aria-valuemin={0} aria-valuemax={total} aria-valuenow={annotated} className="w-24 h-1.5 rounded-full bg-gray-200 overflow-hidden max-md:hidden">
        <div className="h-full rounded-full bg-brand-600 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${total > 0 ? annotated / total * 100 : 0}%` }} />
      </div>
      <span className="text-gray-600 tabular-nums whitespace-nowrap max-sm:hidden">{annotated} of {total} annotated ({percent}%)</span>
    </div>
  )
}
