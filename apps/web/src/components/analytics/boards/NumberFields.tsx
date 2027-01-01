/** "From 23 to 108 px": the exact numbers of a choice, to read and to type. */

import { useId, useState, type FocusEvent, type KeyboardEvent } from 'react';
import type { ImageFilterContract, RangeFields } from '@/lib/explore-filter-contract';
import { rangeEnds, type RangeOf } from './board-logic';
import { ClearButton } from './ClearButton';
import { fieldText, typedFilter, type Measure } from './range-logic';

interface NumberFieldsProps {
  name: RangeOf;
  label: string;
  measure: Measure;
  /** Of the filter, or of a handle that moves at the moment. */
  filters: ImageFilterContract;
  /** The ends of the scale, for the fields of an open side. */
  scale: readonly [from: number, to: number];
  isChosen: boolean;
  onChange: (range: RangeFields) => void;
  onClear: () => void;
}

const SIDES = ['from', 'to'] as const;

export function NumberFields({ name, label, measure, filters, scale, isChosen, onChange, onClear }: NumberFieldsProps) {
  const note = useId();
  const [min, max] = rangeEnds(name).map((end) => fieldText(filters[end], measure));
  /** What is typed and not applied yet. */
  const [typed, setTyped] = useState<readonly [string, string] | null>(null);
  const [problem, setProblem] = useState('');
  // A choice that changes elsewhere takes the place of what was typed
  const now = `${min}|${max}`;
  const [given, setGiven] = useState(now);
  const reset = () => {
    setTyped(null);
    setProblem('');
  };
  if (given !== now) {
    setGiven(now);
    reset();
  }
  const texts = typed ?? [min, max];

  const apply = () => {
    if (!typed) return true;
    const result = typedFilter(name, typed, filters, measure);
    if ('problem' in result) {
      setProblem(result.problem);
      return false;
    }
    reset();
    if (rangeEnds(name).some((end) => result.filter[end as keyof RangeFields] !== filters[end])) onChange(result.filter);
    return true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (apply()) event.currentTarget.select();
    } else if (event.key === 'Escape') {
      // Its first use puts the numbers back, and only then it leaves the field
      event.preventDefault();
      if (typed) reset();
      else event.currentTarget.blur();
    }
  };
  // Numbers that were typed and left count, and those that make no sense are put back
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget) && !apply()) reset();
  };

  return (
    <div onBlur={onBlur} className="relative mt-1 flex h-7 items-center gap-1.5 text-xs text-gray-600">
      {SIDES.map((side, at) => (
        <label key={side} className="flex items-center gap-1.5">
          {at === 0 ? 'From' : 'to'}
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${label}, ${side}`}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? note : undefined}
            value={texts[at]}
            placeholder={fieldText(scale[at], measure)}
            onChange={(event) => {
              setTyped(at === 0 ? [event.target.value, texts[1]] : [texts[0], event.target.value]);
              setProblem('');
            }}
            onKeyDown={onKeyDown}
            className="field type-figure h-7 !min-h-0 !w-16 !px-1.5 !py-0"
          />
        </label>
      ))}
      {measure.unit}
      {/* Above the fields, where there is room for a sentence in the narrowest chart too */}
      {problem && (
        <span id={note} role="alert" className="absolute bottom-full left-0 z-20 mb-1 rounded-xs border border-red-700 bg-white px-2 py-1 text-red-700">
          {problem}
        </span>
      )}
      {isChosen && <ClearButton of={label} onClick={onClear} />}
    </div>
  );
}
