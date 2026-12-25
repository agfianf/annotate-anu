/** One label as a filter: on, only images with a box or an outline of it are shown, within a confidence range if one is set. */

import { ConfidenceRangeSlider } from './ConfidenceRangeSlider';
import { FilterCheckRow } from './FilterCheckRow';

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
      <FilterCheckRow name={label.name} label={`Only images with ${label.name}`} color={label.color} count={count} isOn={isOn} onToggle={onToggle} />
      {range && (
        <div className="px-3 pb-2" role="group" aria-label={`Confidence of ${label.name}`}>
          <ConfidenceRangeSlider min={range.min} max={range.max} onChange={onRangeChange} accentColor="var(--color-brand-500)" />
        </div>
      )}
    </div>
  );
}
