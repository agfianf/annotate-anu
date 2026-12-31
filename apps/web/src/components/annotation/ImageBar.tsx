import { ChevronLeft, ChevronRight, Link as LinkIcon } from '@/components/ui/icons'
import type { ReactNode } from 'react'
import type { Annotation, ImageData, Label } from '@/types/annotations'
import { LabelButtons, LabelRuler } from './LabelButtons'
import { useFittingLabels } from './useFittingLabels'

interface ImageBarProps {
  image: ImageData
  number: number
  count: number
  /** Empty where nothing may be drawn. */
  labels: Label[]
  selectedLabelId: string | null
  onSelectLabel: (labelId: string) => void
  annotations: Annotation[]
  onPrevious: () => void
  onNext: () => void
  onCopyLink: () => void
  children: ReactNode
}

const buttonClass = 'p-1.5 rounded-xs text-gray-600 transition-colors hover:bg-band hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent'

/** Above the canvas: which image this is, moving on to the next, and the label new shapes get. */
export function ImageBar({ image, number, count, labels, selectedLabelId, onSelectLabel, annotations, onPrevious, onNext, onCopyLink, children }: ImageBarProps) {
  const { bar, name, ruler, shown, room } = useFittingLabels(labels.length, labels.findIndex(({ id }) => id === selectedLabelId))
  return (
    <div className="relative shrink-0 bg-white border-b border-rule px-4 max-md:px-2 h-[46px] @container">
      <div ref={bar} className="h-full grid grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(0,1fr)] items-center gap-3 max-md:gap-2">
        <div className="flex items-center gap-3 max-md:gap-2 min-w-0">
          <span className="type-figure whitespace-nowrap text-gray-900">
            <span className="sr-only">Image {number} of {count}</span>
            <span aria-hidden="true">{number} <span className="text-gray-600">/ {count}</span></span>
          </span>
          {labels.length > 0 && <LabelButtons labels={labels} selectedLabelId={selectedLabelId} shown={shown} room={room} annotations={annotations} onSelect={onSelectLabel} />}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={onPrevious} disabled={number <= 1} className={buttonClass} title="Previous image (D)" aria-label="Previous image"><ChevronLeft className="w-4 h-4" /></button>
          <span ref={name} className="type-figure truncate text-gray-900 max-w-[40ch] hidden @sm:block" title={`${image.displayName}, ${image.width} × ${image.height} px`}>{image.displayName}</span>
          <button onClick={onCopyLink} className={`${buttonClass} hidden @sm:block`} title="Copy annotation link" aria-label="Copy annotation link"><LinkIcon className="w-4 h-4" /></button>
          <button onClick={onNext} disabled={number >= count} className={buttonClass} title="Next image (F)" aria-label="Next image"><ChevronRight className="w-4 h-4" /></button>
        </div>
        <div className="flex justify-end min-w-0">{children}</div>
      </div>
      {labels.length > 0 && <LabelRuler ref={ruler} labels={labels} />}
    </div>
  )
}
