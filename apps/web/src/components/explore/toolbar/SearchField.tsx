import { useEffect, useRef, useState } from 'react';
import { Search, X } from '@/components/ui/icons';

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  className?: string;
}

/**
 * Keeps what is being typed to itself and hands it on after 300 ms of rest (at once with Enter), so
 * a keystroke redraws this field and not the gallery.
 */
export function SearchField({ value, onChange, label, placeholder, className = '' }: SearchFieldProps) {
  const [draft, setDraft] = useState(value);
  const [lastValue, setLastValue] = useState(value);
  const timer = useRef<number | undefined>(undefined);

  // The search can also change from outside: a removed chip, "Clear filters", a link with a view.
  if (value !== lastValue) {
    setLastValue(value);
    setDraft(value);
  }
  useEffect(() => () => window.clearTimeout(timer.current), [value]);

  const commit = (next: string, delay: number) => {
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(next), delay);
  };

  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
      <input
        type="search"
        value={draft}
        onChange={(event) => commit(event.target.value, 300)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(draft, 0);
          if (event.key === 'Escape' && draft) {
            event.stopPropagation();
            commit('', 0);
          }
        }}
        aria-label={label}
        placeholder={placeholder}
        className="field w-full text-sm pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
      />
      {draft && (
        <button
          type="button"
          onClick={() => commit('', 0)}
          aria-label="Clear the search"
          className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
