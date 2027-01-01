import type { NumericAggregation } from '@/lib/data-management-client';
import { ChevronRight } from '@/components/ui/icons';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { TileDisplay, type TileDisplayProps } from './TileDisplay';

interface NumericRangeFilterProps extends TileDisplayProps {
  aggregation: NumericAggregation;
  currentRange: { min: number; max: number } | null;
  onRangeChange: (min: number, max: number) => void;
  onClear?: () => void;
  unit?: string;
  /** Display conversion only. Committed values and histogram edges stay in base units. */
  displayDivisor?: number;
  integer?: boolean;
}

export function NumericRangeFilter(props: NumericRangeFilterProps) {
  const [expanded, setExpanded] = useState(true);
  const title = props.aggregation.display_name || props.aggregation.name;
  // A new committed source cancels an obsolete edit, including a pending pointer gesture.
  // Counts alone do not replace drafts. Expansion survives resets and facet changes.
  const source = JSON.stringify([props.currentRange, props.aggregation.min_value, props.aggregation.max_value, props.displayDivisor]);
  return <div>
    <div className="group/row relative flex items-center justify-between gap-2">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left text-xs font-medium text-gray-700 hover:text-gray-900">
        <ChevronRight className={cn('size-3.5 shrink-0 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', expanded && 'rotate-90')} />{title}
      </button>
      <TileDisplay name={title} isVisible={props.isVisible} onToggleVisibility={props.onToggleVisibility} displayColor={props.displayColor} onColorChange={props.onColorChange} />
    </div>
    {expanded && <RangeEditor key={source} {...props} />}
  </div>;
}

function RangeEditor({ aggregation, currentRange, onRangeChange, onClear, unit = '', displayDivisor = 1, integer = ['width', 'height', 'file_size'].includes(aggregation.name) }: NumericRangeFilterProps) {
  const { min_value: lower, max_value: upper, histogram, mean } = aggregation;
  const title = aggregation.display_name || aggregation.name;
  const valid = Number.isFinite(lower) && Number.isFinite(upper) && lower <= upper;
  const span = upper - lower;
  const initial = currentRange ?? { min: lower, max: upper };
  // Fields show at most three decimals. A value that was not edited is put back exactly, so rounding never cuts off the image at the edge.
  const text = (value: number) => String(Number((value / displayDivisor).toFixed(3)));
  const exact = (shown: string) => [initial.min, initial.max, lower, upper].find(value => text(value) === shown.trim()) ?? Number(shown) * displayDivisor;
  const [draft, setDraft] = useState({ min: text(initial.min), max: text(initial.max) });
  const draftRef = useRef(draft);
  const lastCommit = useRef(currentRange);
  const [error, setError] = useState('');
  const drag = useRef<number | null>(null);
  const maximumCount = Math.max(1, ...histogram.map(bin => bin.count));
  const format = (value: number) => (value / displayDivisor).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const updateDraft = (next: typeof draft) => { draftRef.current = next; setDraft(next); setError(''); };
  const commit = (min: number, max: number) => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) {
      setError('Enter numbers from 0 up, the minimum not above the maximum.');
      return;
    }
    if (integer) { min = Math.ceil(min); max = Math.floor(max); }
    if (min > max) { setError('This interval contains no whole values.'); return; }
    updateDraft({ min: text(min), max: text(max) });
    if (lastCommit.current?.min === min && lastCommit.current?.max === max) return;
    lastCommit.current = { min, max };
    onRangeChange(min, max);
  };
  const commitDraft = () => {
    if (!draftRef.current.min.trim() || !draftRef.current.max.trim()) { setError('Enter both bounds.'); return; }
    // Leaving a field that was not changed must not turn into a filter over the full range.
    if (draftRef.current.min === text(initial.min) && draftRef.current.max === text(initial.max)) return;
    commit(exact(draftRef.current.min), exact(draftRef.current.max));
  };
  const cancel = () => {
    updateDraft({ min: text(initial.min), max: text(initial.max) });
    drag.current = null;
  };
  const selectBins = (a: number, b: number) => {
    const first = histogram[Math.min(a, b)];
    const last = histogram[Math.max(a, b)];
    if (!first || !last) return;
    // Histograms are [start, end), except the final bucket includes the maximum.
    const max = integer && last.bucket_end < upper ? Math.ceil(last.bucket_end) - 1 : last.bucket_end;
    commit(first.bucket_start, max);
  };
  const position = (value: number) => span > 0 ? Math.max(0, Math.min(100, (value - lower) / span * 100)) : 0;
  const binAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const value = lower + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span;
    const index = histogram.findIndex(bin => value < bin.bucket_end);
    return index < 0 ? histogram.length - 1 : index;
  };
  const values = { min: exact(draft.min), max: exact(draft.max) };
  return <div className="space-y-2 pt-1.5 text-xs">
    {!valid || !histogram.length ? <p className="text-gray-600">No values available.</p> : <>
      <div className="type-figure flex justify-between gap-2 text-gray-600"><span>{format(lower)}–{format(upper)} {unit}</span><span>Average {format(mean)} {unit}</span></div>
      <div className="relative h-14 touch-none border-b border-rule" aria-label={`${title} histogram`}
        onPointerDown={event => { if (event.button !== 0) return; drag.current = binAt(event); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerUp={event => { if (drag.current !== null) selectBins(drag.current, binAt(event)); drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}>
        {histogram.map((bin, index) => <button type="button" key={bin.bucket_start}
          aria-label={`${title} ${format(bin.bucket_start)} to ${format(bin.bucket_end)} ${unit}: ${bin.count} images`}
          title={`${format(bin.bucket_start)}–${format(bin.bucket_end)} ${unit}: ${bin.count} images`}
          onClick={event => { if (event.detail === 0) selectBins(index, index); }}
          className="absolute bottom-0 border-r border-background bg-brand-500 transition-opacity focus-visible:outline-2 focus-visible:outline-brand-900"
          style={{ left: `${position(bin.bucket_start)}%`, width: `${span > 0 ? (bin.bucket_end - bin.bucket_start) / span * 100 : 100}%`, height: `${bin.count ? Math.max(5, bin.count / maximumCount * 100) : 0}%`, opacity: bin.bucket_start >= values.min && bin.bucket_start <= values.max ? 1 : 0.3 }} />)}
      </div>
      {(['min', 'max'] as const).map(bound => <label key={bound} className="grid grid-cols-[3.75rem_minmax(0,1fr)_5rem] items-center gap-2 text-gray-700">
        <span>{bound === 'min' ? 'Minimum' : 'Maximum'}</span>
        <input type="range" aria-label={`${title} ${bound === 'min' ? 'minimum' : 'maximum'} slider`} min={lower} max={upper} step={integer ? 1 : span / 100 || 1}
          disabled={span === 0} value={Number.isFinite(values[bound]) ? values[bound] : lower} className="w-full cursor-pointer touch-none accent-brand-600"
          onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
          onChange={event => {
            const other = Number(draftRef.current[bound === 'min' ? 'max' : 'min']) * displayDivisor;
            const value = bound === 'min' ? Math.min(Number(event.target.value), other) : Math.max(Number(event.target.value), other);
            updateDraft({ ...draftRef.current, [bound]: text(value) });
          }}
          onPointerUp={commitDraft} onPointerCancel={cancel} onBlur={commitDraft}
          onKeyUp={event => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) commitDraft(); }} />
        <input type="text" inputMode="decimal" aria-label={`${title} ${bound === 'min' ? 'minimum' : 'maximum'}`} value={draft[bound]}
          onChange={event => updateDraft({ ...draftRef.current, [bound]: event.target.value })}
          onBlur={commitDraft} onKeyDown={event => { if (event.key === 'Enter') commitDraft(); if (event.key === 'Escape') cancel(); }}
          className="type-figure h-7 w-full min-w-0 rounded-xs border border-(--control-line) bg-(--field) px-1.5 text-gray-900 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600" />
      </label>)}
    </>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {currentRange !== null && <button type="button" className="h-6 rounded-xs font-medium text-brand-700 hover:underline" onClick={() => { cancel(); if (onClear) onClear(); else onRangeChange(lower, upper); }}>Reset range</button>}
  </div>;
}
