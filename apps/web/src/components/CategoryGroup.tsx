/** A group of tags that opens and closes, to choose tags from. */

import { ChevronRight } from '@/components/ui/icons';
import { useEffect, useRef, useState } from 'react';
import type { TagCategory } from '../lib/data-management-client';
import { getCategorySelectionState } from '../lib/tag-utils';
import { cn } from '../lib/utils';

interface CategoryGroupProps {
  category: TagCategory;
  selectedTagIds: string[];
  onToggleTag: (tagId: string) => void;
  onSelectAll: (categoryId: string) => void;
  showUsageCount?: boolean;
  isDefaultExpanded?: boolean;
  /** Shows the tags whatever the chevron says, for while a search is on. */
  isForcedOpen?: boolean;
}

export default function CategoryGroup({
  category,
  selectedTagIds,
  onToggleTag,
  onSelectAll,
  showUsageCount = false,
  isDefaultExpanded = false,
  isForcedOpen = false,
}: CategoryGroupProps) {
  const [isToggledOpen, setIsToggledOpen] = useState(isDefaultExpanded);
  const isExpanded = isForcedOpen || isToggledOpen;
  const checkboxRef = useRef<HTMLInputElement>(null);

  const name = category.display_name || category.name;
  const tags = category.tags || [];
  const { all, some } = getCategorySelectionState(category, selectedTagIds);

  useEffect(() => {
    if (checkboxRef.current) checkboxRef.current.indeterminate = some;
  }, [some]);

  return (
    <div>
      <div className="flex h-9 items-center gap-2.5 bg-band px-3">
        <input
          ref={checkboxRef}
          type="checkbox"
          checked={all}
          onChange={() => category.id && onSelectAll(category.id)}
          disabled={tags.length === 0}
          aria-label={`All tags of ${name}`}
          className="size-4 shrink-0 cursor-pointer accent-brand-600"
        />
        <button type="button" onClick={() => setIsToggledOpen(!isToggledOpen)} aria-expanded={isExpanded} className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: category.color }} />
          <span className="type-name min-w-0 flex-1 truncate text-gray-900" title={name}>
            {name}
          </span>
          <span className="type-figure text-gray-600">{tags.length.toLocaleString()}</span>
          <ChevronRight className={cn('size-3.5 shrink-0 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', isExpanded && 'rotate-90')} />
        </button>
      </div>

      {isExpanded && tags.length === 0 && <p className="px-3 py-2 text-xs text-gray-600">No tags in this category</p>}
      {isExpanded &&
        tags.map((tag) => {
          const isSelected = selectedTagIds.includes(tag.id);
          return (
            <label key={tag.id} className={cn('flex h-8 cursor-pointer items-center gap-2.5 pl-7 pr-3 transition-colors', isSelected ? 'bg-brand-50' : 'hover:bg-band')}>
              <input type="checkbox" checked={isSelected} onChange={() => onToggleTag(tag.id)} className="size-4 shrink-0 accent-brand-600" />
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: tag.color || category.color }} />
              <span className="min-w-0 flex-1 truncate text-sm text-gray-900" title={tag.name}>
                {tag.name}
              </span>
              {showUsageCount && tag.usage_count != null && <span className="type-figure text-gray-600">{tag.usage_count.toLocaleString()}</span>}
            </label>
          );
        })}
    </div>
  );
}
