import { ChevronLeft, ChevronRight, Link as LinkIcon } from '@/components/ui/icons'
import type { ReactNode } from 'react'
import type { ImageData, Label } from '@/types/annotations'

interface ImageBarProps {
  image: ImageData
  number: number
  count: number
  labels: Label[]
  selectedLabelId: string | null
  onSelectLabel: (labelId: string) => void
  onPrevious: () => void
  onNext: () => void
  onCopyLink: () => void
  children: ReactNode
}

const buttonClass = 'p-1.5 hover:bg-gray-100 rounded transition-colors text-gray-600 hover:text-gray-900 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent'

/** Above the canvas: which image this is, moving on to the next, and the label new shapes get. */
export function ImageBar({ image, number, count, labels, selectedLabelId, onSelectLabel, onPrevious, onNext, onCopyLink, children }: ImageBarProps) {
  const label = labels.find(l => l.id === selectedLabelId)
  return (
    <div className="shrink-0 glass border-b border-gray-200 px-4 max-md:px-2 h-[46px] @container">
      <div className="h-full grid grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(0,1fr)] items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-emerald-700 font-semibold tabular-nums whitespace-nowrap">{number} / {count}</span>
          <span className="text-gray-600 text-xs whitespace-nowrap border-l border-gray-300 pl-3 hidden @2xl:inline">{image.width} × {image.height} px</span>
          {labels.length > 0 && (
            <label className="flex items-center gap-1.5 min-w-0 text-xs text-gray-600 border-l border-gray-300 pl-3" title="Label for new shapes. The keys 1 to 9 choose one as well, or change the label of selected shapes.">
              <span className="sr-only @2xl:not-sr-only">Label</span>
              <span className="w-3 h-3 rounded shrink-0 border border-gray-400/50" style={{ backgroundColor: label?.color }} />
              <select
                value={selectedLabelId ?? ''} onChange={event => onSelectLabel(event.target.value)}
                className="min-w-0 w-16 @sm:w-24 @3xl:w-auto @3xl:max-w-36 truncate bg-white border border-gray-200 rounded px-1 py-0.5 text-gray-900 focus:outline-none focus:border-emerald-500 focus-visible:ring-1 focus-visible:ring-emerald-500"
              >
                {labels.map(({ id, name }, i) => <option key={id} value={id}>{i < 9 ? `${name} (${i + 1})` : name}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={onPrevious} disabled={number <= 1} className={buttonClass} title="Previous image (D)" aria-label="Previous image"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-gray-900 text-sm font-mono truncate max-w-[40ch] hidden @sm:block" title={image.displayName}>{image.displayName}</span>
          <button onClick={onCopyLink} className={`${buttonClass} hidden @sm:block`} title="Copy annotation link" aria-label="Copy annotation link"><LinkIcon className="w-4 h-4" /></button>
          <button onClick={onNext} disabled={number >= count} className={buttonClass} title="Next image (F)" aria-label="Next image"><ChevronRight className="w-4 h-4" /></button>
        </div>
        <div className="flex justify-end min-w-0">{children}</div>
      </div>
    </div>
  )
}
