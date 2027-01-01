import { useState, type ReactNode } from 'react';
import { CheckMark } from '@/components/explore/sidebar/CheckMark';
import { cn } from '@/lib/utils';
import { ClearButton } from './ClearButton';

export interface Row {
  id: string;
  name: string;
  /** Of a label or a tag. */
  color?: string | null;
  title: string;
  /** Right of the row. */
  value: string;
  content: ReactNode;
}

interface RowsProps {
  rows: Row[];
  /** So many at first. */
  limit?: number;
  /** What the rows are, for the button that shows the rest. */
  noun?: string;
  chosen: readonly string[];
  onPick: (id: string) => void;
  onClear: () => void;
}

/** Names with a bar each. A click adds one to what is shown, or takes it away again. */
export function Rows({ rows, limit = 12, noun = 'rows', chosen, onPick, onClear }: RowsProps) {
  const [isOpen, setIsOpen] = useState(false);
  // One that is chosen has to be there to take it off
  const shown = isOpen || rows.length <= limit ? rows : rows.filter(({ id }, place) => place < limit || chosen.includes(id));
  return (
    <>
      <ul className="-mx-2 flex-1">
        {shown.map(({ id, name, color, title, value, content }) => {
          const isOn = chosen.includes(id);
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={isOn}
                title={title}
                onClick={() => onPick(id)}
                className={cn('grid h-7 w-full grid-cols-[minmax(0,min(42%,12rem))_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xs px-2 text-left hover:bg-band focus-visible:-outline-offset-2', isOn && 'bg-brand-50 hover:bg-brand-100')}
              >
                <span className="flex min-w-0 items-center gap-2 text-xs text-gray-900">
                  <CheckMark state={isOn ? 'on' : 'off'} />
                  {color !== undefined && <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: color ?? 'var(--others)' }} />}
                  <span className="truncate">{name}</span>
                </span>
                {/* What is not chosen turns grey, as the bars of the other charts do */}
                <span className={cn('relative block h-2.5', chosen.length > 0 && !isOn && '[--ink:var(--others)]')}>{content}</span>
                <span className="type-figure min-w-9 text-right text-gray-900">{value}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 flex h-6 items-center">
        {rows.length > limit && (
          <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="rounded-xs text-xs font-medium text-brand-700 hover:underline">
            {isOpen ? `Show the ${limit} most common` : `Show all ${rows.length} ${noun}`}
          </button>
        )}
        {chosen.length > 0 && <ClearButton of={noun} onClick={onClear} />}
      </div>
    </>
  );
}

interface LengthsProps {
  parts: { count: number; color: string }[];
  /** Of the longest row. */
  most: number;
  /** The same for all images of the project, if that is not the same: a thin line where its bar would end. */
  all?: { count: number; most: number };
}

/** Parts next to each other. */
export function Lengths({ parts, most, all }: LengthsProps) {
  const width = (count: number, longest: number) => `${(100 * count) / Math.max(longest, 1)}%`;
  return (
    <>
      <span className="absolute inset-0 flex">
        {parts.map(({ count, color }) => (
          <span key={color} className="h-full" style={{ width: width(count, most), minWidth: count > 0 ? 2 : undefined, background: `var(--ink, ${color})`, boxShadow: count > 0 ? '1px 0 hsl(var(--background))' : undefined }} />
        ))}
      </span>
      {all && <span className="absolute -inset-y-0.5 -ml-px w-px bg-gray-500 ring-1 ring-background" style={{ left: width(all.count, all.most) }} />}
    </>
  );
}
