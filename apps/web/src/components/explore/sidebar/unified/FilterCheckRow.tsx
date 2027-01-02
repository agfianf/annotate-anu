/** A filter that is on or off, with how many of the images found it applies to. */

import { shareWords } from '@/lib/share';
import { cn } from '@/lib/utils';
import { CheckMark } from '@/components/ui/CheckMark';
import { ShareBar } from '../ShareBar';

interface FilterCheckRowProps {
  name: string;
  /** Read out instead of the name. */
  label: string;
  /** Color of the square before the name. */
  color?: string;
  /** Class with the colour of the dot before the name, for a status. */
  dot?: string;
  count?: number;
  /** The images found, of which the count is a share. */
  of?: number;
  isOn: boolean;
  onToggle: () => void;
}

export function FilterCheckRow({ name, label, color, dot, count, of, isOn, onToggle }: FilterCheckRowProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isOn}
      aria-label={label}
      onClick={onToggle}
      className={cn('flex h-8 w-full items-center gap-2.5 px-3 text-left transition-colors focus-visible:-outline-offset-2', isOn ? 'bg-brand-50' : 'hover:bg-band')}
    >
      <CheckMark state={isOn ? 'on' : 'off'} />
      {color && <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />}
      {dot && <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />}
      <span className="relative flex h-full min-w-0 flex-1 items-center gap-2.5" title={[name, shareWords(count, of)].filter(Boolean).join('\n')}>
        <span className="min-w-0 flex-1 truncate text-sm text-gray-900">{name}</span>
        {count !== undefined && <span className={cn('type-figure', count > 0 ? 'text-gray-900' : 'text-gray-600')}>{count.toLocaleString()}</span>}
        <ShareBar count={count} of={of} color={color} barClass={dot} />
      </span>
    </button>
  );
}
