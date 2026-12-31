/** Which annotations the list shows. In a job with suggestions of a model these have a tab of their own, because they are no annotations yet. */

import { tabClass } from '@/components/ui/tab-class'
import { cn } from '@/lib/utils'
import type { FilterTabsProps, FilterMode } from './types'

const NAMES: Record<FilterMode, string> = { all: 'All', manual: 'Manual', auto: 'Auto', suggested: 'Suggested' }

export function FilterTabs({ filterMode, onFilterChange, counts }: FilterTabsProps) {
  const hasSuggestions = counts.suggested !== undefined
  const modes: FilterMode[] = hasSuggestions ? ['all', 'manual', 'auto', 'suggested'] : ['all', 'manual', 'auto']
  return (
    <div role="group" aria-label="Which annotations to list" className={cn('flex h-9 overflow-x-auto border-b border-rule px-3', hasSuggestions ? 'gap-3.5' : 'gap-5')}>
      {modes.map(mode => {
        const count = counts[mode] ?? 0
        return (
          <button
            key={mode} type="button" aria-pressed={filterMode === mode} onClick={() => onFilterChange(mode)} className={cn(tabClass(filterMode === mode), 'gap-1.5 text-sm')}
            title={mode === 'suggested' ? `Show what models suggest (${count})` : `Show ${NAMES[mode].toLowerCase()} annotations (${count})`}
          >
            {NAMES[mode]}
            <span className={cn('type-figure', mode === 'suggested' && count > 0 ? 'text-brand-700' : 'text-gray-600')}>{count.toLocaleString()}</span>
          </button>
        )
      })}
    </div>
  )
}

export default FilterTabs
