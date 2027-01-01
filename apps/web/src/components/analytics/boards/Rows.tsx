import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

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
  onPick: (id: string, isAdding: boolean) => void;
}

/** Names with a bar each. A click shows the images of one, and with Ctrl or Shift of several. */
export function Rows({ rows, limit = 12, noun = 'rows', chosen, onPick }: RowsProps) {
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
                onClick={(event) => onPick(id, event.ctrlKey || event.metaKey || event.shiftKey)}
                className={cn('grid h-7 w-full grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xs px-2 text-left hover:bg-band focus-visible:-outline-offset-2', isOn && 'bg-brand-50 hover:bg-brand-100')}
              >
                <span className="flex min-w-0 items-center gap-2 text-xs text-gray-900">
                  {color !== undefined && <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: color ?? 'var(--others)' }} />}
                  <span className="truncate">{name}</span>
                </span>
                <span className={cn('relative block h-2.5', chosen.length > 0 && !isOn && 'opacity-35')}>{content}</span>
                <span className="type-figure min-w-9 text-right text-gray-900">{value}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > limit && (
        <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="mt-2 self-start rounded-xs text-xs font-medium text-brand-700 hover:underline">
          {isOpen ? `Show the ${limit} most common` : `Show all ${rows.length} ${noun}`}
        </button>
      )}
    </>
  );
}

/** Parts next to each other, in front of the grey length of all images. */
export function Lengths({ parts, all, most }: { parts: { count: number; color: string }[]; all: number; most: number }) {
  const width = (count: number) => `${(100 * count) / Math.max(most, 1)}%`;
  return (
    <>
      <span className="absolute inset-y-0 left-0 bg-others" style={{ width: width(all) }} />
      <span className="absolute inset-0 flex">
        {parts.map(({ count, color }) => (
          <span key={color} className="h-full" style={{ width: width(count), minWidth: count > 0 ? 2 : undefined, background: color, boxShadow: count > 0 ? '1px 0 hsl(var(--background))' : undefined }} />
        ))}
      </span>
    </>
  );
}
