import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, X } from '@/components/ui/icons'
import { OVERLAP_KINDS, type Overlaps } from '@/hooks/useOverlaps'
import type { OverlapKind, OverlapOperation } from '@/lib/overlaps'
import { cn } from '@/lib/utils'
import type { Annotation, Label } from '@/types/annotations'

const KINDS: Record<OverlapKind, { name: string; title: string; none: string }> = {
  overlap: { name: 'Overlapping', title: 'They share a part of their area', none: 'No shapes overlap' },
  inside: { name: 'Inside', title: 'The smaller one lies in the larger one', none: 'No shape lies inside another' },
  touch: { name: 'Touching', title: 'They share an edge or a corner', none: 'No shapes touch' },
}
/** For one pair, whose shapes have letters, and for all. */
const OPERATIONS: Array<{ operation: OverlapOperation; one: string; all: string; title: string }> = [
  { operation: 'merge', one: 'Merge', all: 'Merge', title: 'Both become one shape with the label of the larger one. Two boxes become a box around both' },
  { operation: 'cutLarger', one: 'Cut A', all: 'Cut the larger', title: 'The larger one loses what both share. A box becomes a polygon when the rest is no box' },
  { operation: 'cutSmaller', one: 'Cut B', all: 'Cut the smaller', title: 'The smaller one loses what both share. A box becomes a polygon when the rest is no box' },
  { operation: 'deleteSmaller', one: 'Delete B', all: 'Delete the smaller', title: 'The smaller one goes' },
]

const button = 'flex h-7 items-center justify-center rounded-xs px-2 whitespace-nowrap hover:bg-[#2a2a30] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#ffffff] disabled:opacity-40 disabled:hover:bg-transparent'
const Segment = ({ isOn, onClick, title, children }: { isOn: boolean; onClick: () => void; title?: string; children: ReactNode }) => (
  <button type="button" aria-pressed={isOn} title={title} onClick={onClick} className={cn(button, isOn ? 'bg-[#3a3a41] text-[#ffffff]' : 'text-[#d3d3d9]')}>{children}</button>
)

function Shape({ letter, annotation, label }: { letter: string; annotation: Annotation; label: Label | undefined }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={`${letter}: ${label?.name ?? 'Unknown'}, a ${annotation.type === 'rectangle' ? 'box' : 'polygon'}`}>
      <b className="font-semibold">{letter}</b>
      <span className="size-2 shrink-0 rounded-xs" style={{ backgroundColor: label?.color }} />
      <span className="max-w-32 truncate">{label?.name ?? 'Unknown'}</span>
    </span>
  )
}

/** On top of the canvas while overlaps are shown: which pair this is, and what can be done about it. */
export function OverlapsBar({ overlaps, labels, isReadOnly, isLoading }: { overlaps: Overlaps; labels: readonly Label[]; isReadOnly: boolean; isLoading: boolean }) {
  const { kind, counts, pairs, pair, position, isForAll } = overlaps
  const labelOf = ({ labelId }: Annotation) => labels.find(({ id }) => id === labelId)
  const isLooking = isLoading || !overlaps.isReady
  return (
    <div role="group" aria-label="Overlaps" className="absolute left-1/2 top-3 z-10 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-xs bg-[#0e0e10] text-xs font-medium text-[#ffffff] shadow-lg shadow-black/35">
      <div className="flex flex-wrap items-center gap-1 p-1">
        {OVERLAP_KINDS.map(each => (
          <Segment key={each} isOn={each === kind} title={KINDS[each].title} onClick={() => overlaps.setKind(each)}>
            {KINDS[each].name}<span className="ml-1.5 font-mono tabular-nums">{isLooking ? '…' : counts[each].toLocaleString()}</span>
          </Segment>
        ))}
        <label className={cn(button, 'ml-2 cursor-pointer gap-1.5 text-[#d3d3d9]')} title="Leave out pairs with two different labels">
          <input type="checkbox" checked={overlaps.sameLabel} onChange={event => overlaps.setSameLabel(event.target.checked)} className="size-3.5 accent-brand-500" />
          Same label only
        </label>
        <button type="button" onClick={overlaps.toggle} className={cn(button, 'ml-auto w-7 px-0')} title="Stop showing overlaps (O)" aria-label="Stop showing overlaps"><X className="size-4" /></button>
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-1 border-t border-[#3a3a41] p-1">
        {!pair ? <p role="status" className="px-2 text-[#d3d3d9]">{isLooking ? 'Looking for overlaps...' : `${KINDS[kind].none} here.`}</p> : (
          <>
            <button type="button" onClick={() => overlaps.step(-1)} className={cn(button, 'w-7 px-0')} title="Pair before this one ([)" aria-label="Previous pair"><ChevronLeft className="size-4" /></button>
            <span role="status" className="min-w-14 text-center font-mono tabular-nums">{position + 1} / {pairs.length}</span>
            <button type="button" onClick={() => overlaps.step(1)} className={cn(button, 'w-7 px-0')} title="Next pair (])" aria-label="Next pair"><ChevronRight className="size-4" /></button>
            <span className={cn('flex min-w-0 items-center gap-3 px-2', isForAll && 'opacity-40')}>
              <Shape letter="A" annotation={pair.larger} label={labelOf(pair.larger)} />
              <Shape letter="B" annotation={pair.smaller} label={labelOf(pair.smaller)} />
              {kind !== 'touch' && <span className="whitespace-nowrap font-normal text-[#d3d3d9]" title={`${Math.round(pair.area).toLocaleString()} square pixels`}>{pair.share < 0.01 ? 'under 1' : Math.round(pair.share * 100)}% of B shared</span>}
            </span>
            {!isReadOnly && (
              <span className="ml-auto flex flex-wrap items-center gap-1">
                {pairs.length > 1 && (
                  <span role="group" aria-label="Change" className="mr-1 flex items-center rounded-xs border border-[#3a3a41]">
                    <Segment isOn={!isForAll} onClick={() => overlaps.setIsForAll(false)}>This pair</Segment>
                    <Segment isOn={isForAll} onClick={() => overlaps.setIsForAll(true)} title="What you choose next is done to all pairs in this list">All {pairs.length.toLocaleString()}</Segment>
                  </span>
                )}
                {OPERATIONS.filter(({ operation }) => overlaps.isPossible(operation)).map(({ operation, one, all, title }) => (
                  <button
                    key={operation} type="button" title={title} onClick={() => overlaps.apply(operation)}
                    onPointerEnter={() => overlaps.preview(operation)} onPointerLeave={() => overlaps.preview(null)} onFocus={() => overlaps.preview(operation)} onBlur={() => overlaps.preview(null)}
                    className={cn(button, 'bg-[#ffffff] text-[#0e0e10] hover:bg-[#dbe7ff]')}
                  >
                    {isForAll && pairs.length > 1 ? all : one}
                  </button>
                ))}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
