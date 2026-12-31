import { ChevronRight } from '@/components/ui/icons'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { plural } from '@/lib/plural'

interface JobProgressProps {
  annotated: number
  total: number
  /** Images on which a model suggests something. */
  withSuggestions: number
  onNextEmpty: () => void
  onNextSuggested: () => void
}

const link = 'flex items-center gap-0.5 rounded-xs px-1.5 py-0.5 font-medium text-brand-700 hover:text-brand-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand-600'

/** How far the images are, as it is on the page now, with the ways to those that still need work. */
export function JobProgress({ annotated, total, withSuggestions, onNextEmpty, onNextSuggested }: JobProgressProps) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="type-figure whitespace-nowrap text-gray-900 @max-[330px]:hidden">{annotated.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()} annotated</span></span>
      <div role="progressbar" aria-label="Images with annotations" aria-valuemin={0} aria-valuemax={total} aria-valuenow={annotated} className="w-40 @max-[620px]:hidden">
        <ProgressBar done={annotated} total={total} />
      </div>
      {annotated < total && (
        <button type="button" onClick={onNextEmpty} className={`${link} @max-[430px]:hidden`} title="Next image without annotations (Shift + F)">
          Next empty<ChevronRight className="size-3.5" />
        </button>
      )}
      {withSuggestions > 0 && (
        <button type="button" onClick={onNextSuggested} className={`${link} @max-[760px]:hidden`} title="Next image with open suggestions (Shift + A)">
          {plural(withSuggestions, 'image')} with suggestions<ChevronRight className="size-3.5" />
        </button>
      )}
    </div>
  )
}
