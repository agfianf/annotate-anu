/** A filter that is on or off, with how many of the images found it applies to. */

import { Check } from '@/components/ui/icons';

interface FilterCheckRowProps {
  name: string;
  /** Read out instead of the name. */
  label: string;
  /** Color of the square before the name. */
  color?: string;
  count?: number;
  isOn: boolean;
  onToggle: () => void;
}

export function FilterCheckRow({ name, label, color, count, isOn, onToggle }: FilterCheckRowProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isOn}
      aria-label={label}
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
      {color && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />}
      <span className="min-w-0 flex-1 truncate text-sm text-slate-700" title={name}>
        {name}
      </span>
      {count !== undefined && <span className="text-xs tabular-nums text-gray-600">{count.toLocaleString()}</span>}
    </button>
  );
}
