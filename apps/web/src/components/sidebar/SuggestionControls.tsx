import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { Check, ChevronRight, Loader2 } from '@/components/ui/icons'
import { ConfidenceSlider } from '@/components/annotation/ConfidenceSlider'
import type { Suggestions } from '@/hooks/useSuggestions'
import { describeServiceError } from '@/lib/api-error'
import { plural } from '@/lib/plural'
import { countByPercent, percentOf } from '@/lib/suggestions'

const button = 'flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xs px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 tabular-nums'

/** Accept or reject many suggestions of the image at once: all of them, or those that a search has left in the list. */
export function SuggestionControls({ suggestions, listed }: { suggestions: Suggestions; listed: ReadonlySet<string> | null }) {
  const { onImage, percent, setPercent, acceptThese, rejectThese } = suggestions
  const current = useMemo(() => listed ? onImage.filter(({ id }) => listed.has(id)) : onImage, [onImage, listed])
  const [above, below] = [suggestions.above, suggestions.below].map(ids => listed ? ids.filter(id => listed.has(id)) : ids)
  const byPercent = useMemo(() => countByPercent(current), [current])
  // Some models do not say how sure they are, so there is nothing to choose by
  const all = useMemo(() => current.length > 0 && current.every(a => percentOf(a) === null) ? current.map(a => a.id) : null, [current])
  return (
    <div role="group" aria-label="Accept or reject many" className="space-y-1 text-xs text-gray-700">
      {!all && <ConfidenceSlider height={34} byPercent={byPercent} percent={percent} onChange={setPercent} />}
      <div className="flex gap-1.5">
        <button type="button" disabled={!all && above.length === 0} onClick={() => acceptThese(all ?? above)} className={`${button} bg-primary text-primary-foreground enabled:hover:bg-primary-hover`}>
          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />Accept {all ? `all ${all.length}` : above.length}
        </button>
        <button type="button" disabled={!all && below.length === 0} onClick={() => rejectThese(all ?? below)} className={`${button} border border-(--control-line) bg-white text-gray-700 enabled:hover:bg-band`}>
          {all ? `Reject all ${all.length}` : `Reject the other ${below.length}`}
        </button>
      </div>
    </div>
  )
}

/** What there is to decide in the whole job, or what was just decided there, with the way back. */
export function JobSuggestionsLine({ suggestions, isReadOnly, onDecide }: { suggestions: Suggestions; isReadOnly: boolean; onDecide: () => void }) {
  const { total, lastDecision, undoOnJob } = suggestions
  const [isUndoing, setIsUndoing] = useState(false)
  const undo = async () => {
    setIsUndoing(true)
    try {
      const reopened = await undoOnJob()
      toast.success(`${plural(reopened, 'suggestion')} open again`)
    } catch (error) {
      toast.error(`The suggestions could not be opened again. ${describeServiceError(error)}`)
    } finally {
      setIsUndoing(false)
    }
  }
  const link = 'ml-auto flex items-center gap-0.5 rounded-xs font-medium text-brand-700 hover:text-brand-900 disabled:opacity-50'
  return (
    <>
      {lastDecision && (
        <p role="status" className="flex h-7 items-center text-xs text-gray-700">
          <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-success-700" />{lastDecision.action === 'accept' ? 'Accepted' : 'Rejected'} {lastDecision.ids.length.toLocaleString()} in {plural(lastDecision.images, 'image')}</span>
          <button type="button" onClick={() => void undo()} disabled={isUndoing} className={link}>{isUndoing && <Loader2 className="h-3 w-3 animate-spin" />}Undo</button>
        </p>
      )}
      {total > 0 && (
        <p className="flex h-7 items-center text-xs text-gray-600">
          Whole job: {plural(total, 'suggestion')}
          {!isReadOnly && <button type="button" onClick={onDecide} className={link}>Decide on all<ChevronRight className="h-3 w-3" strokeWidth={2} /></button>}
        </p>
      )}
    </>
  )
}
