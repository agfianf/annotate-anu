/** A filter of the side panel that opens a searchable list: header, button, search, list, and the states of a list that has to be fetched. */

import { useVirtualizer } from '@tanstack/react-virtual';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Floating } from '@/components/ui/Floating';
import { ChevronDown, RefreshCw } from '@/components/ui/icons';
import { SearchField } from '@/components/ui/SearchField';
import { rowClass, triggerClass } from '@/components/ui/dropdown-class';
import { describeError } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { CheckMark } from '@/components/ui/CheckMark';

interface FilterDropdownProps<Item> {
  title: string;
  /** Text of the button while nothing is chosen. */
  placeholder: string;
  /** Text of the button for a choice, such as "3 folders". */
  chosenLabel?: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  search: string;
  onSearchChange: (search: string) => void;
  searchLabel: string;
  items: Item[];
  itemKey: (item: Item) => string;
  isSelected: (item: Item) => boolean;
  onToggleItem: (item: Item) => void;
  renderItem: (item: Item) => ReactNode;
  rowHeight: number;
  isLoading: boolean;
  loadingLabel: string;
  error: unknown;
  errorTitle: string;
  onRetry: () => void;
  isRetrying: boolean;
  emptyLabel: string;
  onSelectAll?: () => void;
  onClear?: () => void;
}

/** The arrow keys go from the search into the list and through it. The rows around the one in focus are always there, and the focus scrolls. */
function onListKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  event.stopPropagation();
  if (at === 0 && event.key === 'ArrowUp') event.currentTarget.querySelector('input')?.focus();
  else rows[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
}

const linkButton = 'rounded-xs text-xs font-medium text-brand-700 hover:underline';

export function FilterDropdown<Item>({
  title, placeholder, chosenLabel, isOpen, onOpenChange, search, onSearchChange, searchLabel, items, itemKey, isSelected,
  onToggleItem, renderItem, rowHeight, isLoading, loadingLabel, error, errorTitle, onRetry, isRetrying, emptyLabel,
  onSelectAll, onClear,
}: FilterDropdownProps<Item>) {
  const listRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => rowHeight,
    overscan: 5,
  });

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-gray-700">{title}</p>

      <button ref={setButton} type="button" onClick={() => onOpenChange(!isOpen)} aria-haspopup="dialog" aria-label={`${title}: ${chosenLabel ?? placeholder}`} aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} className={cn(triggerClass({ isOpen, isOn: !!chosenLabel }), 'w-full')}>
        <span className={cn('min-w-0 flex-1 truncate', !chosenLabel && 'text-gray-600')}>{chosenLabel ?? placeholder}</span>
        <ChevronDown className="size-3.5 shrink-0 text-gray-600" />
      </button>

      {isOpen && button && (
        <Floating id={panelId} anchor={button} onClose={() => onOpenChange(false)} isAsWide wants={320} role="dialog" aria-label={title} onKeyDown={onListKeyDown} className="min-w-56">
          {error ? (
            <div role="alert" className="space-y-2 p-3 text-xs text-gray-600">
              <p className="type-name text-gray-900">{errorTitle}</p>
              <p>{describeError(error)}</p>
              <Button variant="outline" size="sm" onClick={onRetry} disabled={isRetrying}>
                <RefreshCw className={cn(isRetrying && 'animate-spin')} />
                Try again
              </Button>
            </div>
          ) : (
            <>
              <div className="shrink-0 border-b border-rule p-2">
                <SearchField label={searchLabel} value={search} onChange={onSearchChange} className="block" />
              </div>
              {(onSelectAll || onClear) && (
                <div className="flex h-8 shrink-0 items-center gap-3 border-b border-rule px-3">
                  {onSelectAll && !isLoading && items.length > 0 && (
                    <button type="button" onClick={onSelectAll} className={linkButton}>
                      Choose all {items.length.toLocaleString()}
                    </button>
                  )}
                  {onClear && (
                    <button type="button" onClick={onClear} className={linkButton}>
                      Clear
                    </button>
                  )}
                </div>
              )}
              <div ref={listRef} className="max-h-60 min-h-0 overflow-y-auto overscroll-contain" aria-busy={isLoading}>
                {isLoading ? (
                  <div role="status" className="space-y-1.5 p-2">
                    <p className="text-xs text-gray-600">{loadingLabel}</p>
                    {[0, 1, 2, 3].map((row) => (
                      <div key={row} className="skeleton" style={{ height: rowHeight - 8 }} />
                    ))}
                  </div>
                ) : items.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-gray-600">{emptyLabel}</p>
                ) : (
                  <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                    {virtualizer.getVirtualItems().map((row) => {
                      const item = items[row.index];
                      const isChecked = isSelected(item);
                      return (
                        <button
                          key={itemKey(item)}
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          onClick={() => onToggleItem(item)}
                          className={cn(rowClass, 'absolute left-0 top-0 min-h-0! text-gray-900 focus-visible:-outline-offset-2', isChecked ? 'bg-brand-50 hover:bg-brand-100' : 'hover:bg-band')}
                          style={{ height: row.size, transform: `translateY(${row.start}px)` }}
                        >
                          <CheckMark state={isChecked ? 'on' : 'off'} />
                          {renderItem(item)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </Floating>
      )}
    </div>
  );
}
