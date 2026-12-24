/** One label as a filter: on, only images with a box or an outline of it are shown, within a confidence range if one is set. */

import { Check } from '@/components/ui/icons';
import { ConfidenceRangeSlider } from './ConfidenceRangeSlider';

interface AnnotationLabelRowProps {
  label: { id: string; name: string; color: string };
  /** How many of the images found have this label. */
  count?: number;
  /** In percent. Undefined while the label does not filter. */
  range?: { min: number; max: number };
  onToggle: () => void;
  onRangeChange: (min: number, max: number) => void;
}

export function AnnotationLabelRow({ label, count, range, onToggle, onRangeChange }: AnnotationLabelRowProps) {
  const isOn = range !== undefined;
  return (
    <div className={isOn ? 'rounded-md bg-brand-50' : undefined}>
      <button
        type="button"
        role="checkbox"
        aria-checked={isOn}
        aria-label={`Only images with ${label.name}`}
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-gray-100"
      >
        <span
          aria-hidden="true"
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors ${
            isOn ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-400 bg-white dark:border-control!'
          }`}
        >
          {isOn && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: label.color }} />
        <span className="min-w-0 flex-1 truncate text-sm text-slate-700" title={label.name}>
          {label.name}
        </span>
        {count !== undefined && <span className="text-xs tabular-nums text-gray-600">{count.toLocaleString()}</span>}
      </button>
      {range && (
        <div className="px-3 pb-2" role="group" aria-label={`Confidence of ${label.name}`}>
          <ConfidenceRangeSlider min={range.min} max={range.max} onChange={onRangeChange} accentColor="var(--color-brand-500)" />
        </div>
      )}
    </div>
  );
}
