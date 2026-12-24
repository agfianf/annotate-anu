import { memo, useRef, useState, type Ref } from 'react'
import { ChevronDown } from '@/components/ui/icons'
import type { Annotation, Label } from '@/types/annotations'
import { LabelMenu } from './LabelMenu'

const buttonClass = 'flex h-7 min-w-0 max-w-full items-center gap-1.5 whitespace-nowrap rounded px-[7px] text-xs font-medium ring-1 ring-inset transition-colors'
const plain = 'bg-white text-gray-700 ring-border hover:bg-gray-100'
const chosen = 'bg-primary text-primary-foreground ring-primary hover:bg-primary-hover'

function LabelFace({ label, position }: { label: Label; position: number }) {
  return (
    <>
      <span aria-hidden className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: label.color }} />
      <span className="max-w-40 truncate">{label.name}</span>
      {position < 9 && <span aria-hidden className="text-[11px] opacity-75">{position + 1}</span>}
    </>
  )
}

const MoreFace = ({ count }: { count: number }) => <><span className="tabular-nums">{count} more</span><ChevronDown className="size-3 shrink-0" strokeWidth={2.5} /></>

/** Every button the bar could need, for its width only. */
export const LabelRuler = memo(function LabelRuler({ labels, ref }: { labels: Label[]; ref: Ref<HTMLDivElement> }) {
  return (
    <div aria-hidden className="invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
      <div ref={ref} className="flex w-max gap-1">
        {labels.map((label, i) => <span key={label.id} className={buttonClass}><LabelFace label={label} position={i} /></span>)}
        <span className={buttonClass}><MoreFace count={labels.length} /></span>
      </div>
    </div>
  )
})

interface LabelButtonsProps {
  labels: Label[]
  selectedLabelId: string | null
  /** Positions of the labels that have room, from useFittingLabels. */
  shown: number[]
  /** The width of the one button that stands for all labels when none has room of its own. */
  room?: number
  /** Those of the image on screen, for the counts in the list. */
  annotations: Annotation[]
  onSelect: (labelId: string) => void
}

/** The label for new shapes, as buttons: the ones that have room, and a list of all of them behind the last button. */
export function LabelButtons({ labels, selectedLabelId, shown, room, annotations, onSelect }: LabelButtonsProps) {
  const more = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const inUse = labels.find(({ id }) => id === selectedLabelId)
  const hidden = labels.length - shown.length
  const isSingle = shown.length === 0
  return (
    <div role="group" aria-label="Label for new shapes" className="flex min-w-0 items-center gap-1 border-l border-gray-300 pl-3 max-md:pl-2">
      {shown.map(position => {
        const label = labels[position]
        if (!label) return null
        const key = position < 9 ? `${position + 1}` : undefined
        const isChosen = label.id === selectedLabelId
        return (
          <button
            key={label.id} type="button" aria-label={label.name} aria-pressed={isChosen} aria-keyshortcuts={key}
            title={`${label.name}: label for new shapes.${key ? ` The key ${key} chooses it as well, or gives it to the selected shapes.` : ''}`}
            onClick={event => {
              onSelect(label.id)
              // The canvas and the shortcuts get the keys back
              event.currentTarget.blur()
            }}
            className={`${buttonClass} ${isChosen ? chosen : plain}`}
          >
            <LabelFace label={label} position={position} />
          </button>
        )
      })}
      {hidden > 0 && (
        <button
          ref={more} type="button" aria-haspopup="listbox" aria-expanded={anchor !== null}
          aria-label={isSingle ? `${inUse?.name ?? 'No label'}, choose another label` : `${hidden} more labels`} title={isSingle ? inUse?.name : 'All labels'}
          onClick={() => setAnchor(anchor ? null : more.current)} style={{ maxWidth: room }}
          className={`${buttonClass} ${isSingle ? chosen : 'bg-brand-50 text-brand-900 ring-brand-200 hover:bg-brand-100'}`}
        >
          {isSingle && inUse ? (
            <>
              <span aria-hidden className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: inUse.color }} />
              <span className="truncate">{inUse.name}</span>
              <ChevronDown className="size-3 shrink-0" strokeWidth={2.5} />
            </>
          ) : <MoreFace count={hidden} />}
        </button>
      )}
      {anchor && <LabelMenu labels={labels} selectedLabelId={selectedLabelId} annotations={annotations} anchor={anchor} onSelect={onSelect} onClose={() => setAnchor(null)} />}
    </div>
  )
}
