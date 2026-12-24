import { Loader2, Sparkles } from '@/components/ui/icons'

interface AIModeIndicatorProps {
  /** The prompt that runs by itself on every image that gets opened. */
  prompt: string
  isProcessing: boolean
}

/** Says that opening an image also starts the AI. Every other mode waits for a button, so it needs no sign. */
export function AIModeIndicator({ prompt, isProcessing }: AIModeIndicatorProps) {
  return (
    <div
      role="status"
      className="flex min-w-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"
    >
      {isProcessing ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 shrink-0" />}
      <span className="truncate">
        {isProcessing ? 'Looking for' : 'Runs on every image'}
        {prompt && (isProcessing ? ` "${prompt}"` : `: "${prompt}"`)}
      </span>
    </div>
  )
}
