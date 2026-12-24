/** A filter of the side panel that opens a searchable list: header, button, search, list, and the states of a list that has to be fetched. */

import { useVirtualizer } from '@tanstack/react-virtual';
import { useId, useRef, type ReactNode } from 'react';
import { Check, ChevronDown, Eye, EyeOff, Search } from '@/components/ui/icons';
import { ErrorState } from '@/components/ui/PageState';
import { DEFAULT_CHIP_COLOR } from '@/lib/colors';
import { ColorDot } from './ColorDot';

/** How the value of this filter is drawn on the tiles. */
export interface TileDisplayProps {
  isVisible?: boolean;
  onToggleVisibility?: () => void;
  displayColor?: string;
  onColorChange?: (color: string) => void;
}

interface FilterDropdownProps<Item> extends TileDisplayProps {
  title: string;
  /** Text of the button while nothing is chosen. */
  placeholder: string;
  /** Text of the button for a choice, such as "3 folders". */
  chosenLabel?: string;
  isOpen: boolean;
  onToggleOpen: () => void;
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

const linkButton = 'rounded px-1.5 py-1 text-xs font-medium text-brand-800 hover:bg-brand-50';

export function FilterDropdown<Item>({
  title, placeholder, chosenLabel, isOpen, onToggleOpen, search, onSearchChange, searchLabel, items, itemKey, isSelected,
  onToggleItem, renderItem, rowHeight, isLoading, loadingLabel, error, errorTitle, onRetry, isRetrying, emptyLabel,
  onSelectAll, onClear, isVisible = true, onToggleVisibility, displayColor = DEFAULT_CHIP_COLOR, onColorChange,
}: FilterDropdownProps<Item>) {
  const listRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => rowHeight,
    overscan: 5,
  });

  return (
    <div className="pl-[7px]">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-xs font-medium text-gray-800">{title}</span>
        {onToggleVisibility && (
          <span className="flex items-center gap-2">
            {isVisible && <ColorDot name={title} color={displayColor} onChange={onColorChange} />}
            <button
              type="button"
              onClick={onToggleVisibility}
              aria-pressed={isVisible}
              aria-label={`Show ${title.toLowerCase()} on the images`}
              title={isVisible ? `Hide ${title.toLowerCase()} on the images` : `Show ${title.toLowerCase()} on the images`}
              className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${isVisible ? 'text-brand-700 hover:bg-brand-100' : 'text-gray-500 hover:bg-gray-100'}`}
            >
              {isVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
          </span>
        )}
      </div>

      <button type="button" onClick={onToggleOpen} aria-expanded={isOpen} aria-controls={panelId} className="field flex items-center justify-between gap-2 text-left text-sm">
        <span className={`truncate ${chosenLabel ? '' : 'text-gray-600'}`}>{chosenLabel ?? placeholder}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-500 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div id={panelId} className="mt-1.5 overflow-hidden rounded-lg border border-gray-300 bg-white">
          {error ? (
            <ErrorState title={errorTitle} error={error} onRetry={onRetry} isRetrying={isRetrying} className="px-3 py-4" />
          ) : (
            <>
              <div className="relative border-b border-gray-200 p-2">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => onSearchChange(event.target.value)}
                  aria-label={searchLabel}
                  placeholder={searchLabel}
                  className="field py-1.5 pl-8 text-xs"
                />
              </div>
              {(onSelectAll || onClear) && (
                <div className="flex items-center gap-1 border-b border-gray-200 px-1.5 py-1">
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
              <div ref={listRef} className="max-h-60 overflow-y-auto" aria-busy={isLoading}>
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
                          className={`absolute left-0 top-0 flex w-full items-center gap-2 px-2 text-left text-xs text-gray-900 hover:bg-brand-50 ${isChecked ? 'bg-brand-50' : ''}`}
                          style={{ height: row.size, transform: `translateY(${row.start}px)` }}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isChecked ? 'border-brand-600 bg-brand-600' : 'border-gray-400 bg-white dark:border-control!'}`}
                          >
                            {isChecked && <Check className="h-3 w-3 text-white" />}
                          </span>
                          {renderItem(item)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
