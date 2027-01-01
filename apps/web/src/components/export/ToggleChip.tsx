import { cn } from '@/lib/utils';

interface ToggleChipProps {
  name: string;
  color: string;
  title?: string;
  isChosen: boolean;
  onToggle: () => void;
}

/** A label or a tag that can be chosen, next to others of its kind. */
export const ToggleChip = ({ name, color, title = name, isChosen, onToggle }: ToggleChipProps) => (
  <button
    type="button"
    aria-pressed={isChosen}
    title={title}
    onClick={onToggle}
    className={cn('inline-flex h-7 max-w-full items-center gap-2 rounded-xs border px-2 text-sm text-gray-900 transition-colors', isChosen ? 'border-brand-600 bg-brand-50' : 'border-rule hover:bg-band')}
  >
    <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
    <span className="truncate">{name}</span>
  </button>
);
