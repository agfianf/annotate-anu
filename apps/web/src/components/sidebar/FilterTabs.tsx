/** Which annotations the list shows. In a job with suggestions of a model these have a tab of their own, because they are no annotations yet. */

import { Bot, Lightbulb } from '@/components/ui/icons';
import type { FilterTabsProps, FilterMode } from './types';

const NAMES: Record<FilterMode, string> = { all: 'All', manual: 'Manual', auto: 'Auto', suggested: 'Suggested' };

export function FilterTabs({ filterMode, onFilterChange, counts }: FilterTabsProps) {
  const hasSuggestions = counts.suggested !== undefined;
  const modes: FilterMode[] = hasSuggestions ? ['all', 'manual', 'auto', 'suggested'] : ['all', 'manual', 'auto'];

  return (
    <div className="flex gap-1 p-1 bg-gray-100 rounded-lg dark:bg-canvas">
      {modes.map(mode => {
        const isActive = filterMode === mode;
        const count = counts[mode] ?? 0;
        // Only one of them can have the mark, or it would mean two things
        const isMarked = mode === (hasSuggestions ? 'suggested' : 'auto');
        const isBlue = isActive || mode === 'suggested';

        return (
          <button
            key={mode}
            aria-pressed={isActive}
            onClick={() => onFilterChange(mode)}
            className={`
              py-1.5 text-xs font-medium rounded-md transition-all
              flex items-center justify-center gap-1 whitespace-nowrap
              ${hasSuggestions ? 'grow px-1' : 'flex-1 px-2'}
              ${isActive
                ? 'bg-white dark:bg-gray-200 text-brand-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
              }
            `}
            title={mode === 'suggested' ? `Show what models suggest (${count})` : `Show ${NAMES[mode].toLowerCase()} annotations (${count})`}
          >
            {isMarked && (hasSuggestions ? <Lightbulb className="w-3 h-3" /> : <Bot className="w-3 h-3" />)}
            <span>{NAMES[mode]}</span>
            <span className={`
              px-1.5 text-xs rounded-full tabular-nums ${hasSuggestions ? '' : 'ml-1'}
              ${isBlue
                ? 'bg-brand-100 text-brand-700'
                : 'bg-gray-200 text-gray-600'
              }
            `}>
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default FilterTabs;
