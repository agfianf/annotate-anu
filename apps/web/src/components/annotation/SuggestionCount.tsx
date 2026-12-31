import { Lightbulb } from '@/components/ui/icons'
import { plural } from '@/lib/plural'

/** How many suggestions of an image are still open, on its small picture. */
export const SuggestionCount = ({ count }: { count: number }) => (
  <span title={`${plural(count, 'suggestion')} to decide on`} className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-xs bg-[#e0e8ff] px-1.5 py-0.5 text-[11px] font-semibold leading-[14px] text-[#1a3796] tabular-nums">
    <Lightbulb className="h-2.5 w-2.5" strokeWidth={2.2} />{count.toLocaleString()}
  </span>
)
