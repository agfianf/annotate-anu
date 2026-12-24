/**
 * CategoryGroup Component
 * Collapsible category with nested tags for tag selection modals
 */

import { Check, ChevronDown, ChevronRight } from '@/components/ui/icons';
import { useEffect, useRef, useState } from 'react';
import type { TagCategory } from '../lib/data-management-client';
import { getCategorySelectionState } from '../lib/tag-utils';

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

  const categoryTags = category.tags || [];
  const selectionState = getCategorySelectionState(category, selectedTagIds);

  // Update checkbox indeterminate state
  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = selectionState.some;
    }
  }, [selectionState.some]);

  const handleHeaderClick = () => {
    setIsToggledOpen(!isToggledOpen);
  };

  const handleToggleTag = (tagId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleTag(tagId);
  };

  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 transition-colors hover:bg-emerald-50/50">
        <input
          ref={checkboxRef}
          type="checkbox"
          checked={selectionState.all}
          onChange={() => category.id && onSelectAll(category.id)}
          disabled={categoryTags.length === 0}
          aria-label={`All tags of ${category.display_name || category.name}`}
          className="h-4 w-4 cursor-pointer accent-emerald-600"
        />
        <button type="button" onClick={handleHeaderClick} aria-expanded={isExpanded} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="h-3 w-3 flex-shrink-0 rounded-full border border-black/10" style={{ backgroundColor: category.color }} />
          <span className="flex-1 truncate text-sm font-semibold text-gray-900">{category.display_name || category.name}</span>
          <span className="text-xs tabular-nums text-gray-600">{categoryTags.length}</span>
          {isExpanded ? <ChevronDown className="h-4 w-4 text-gray-500" /> : <ChevronRight className="h-4 w-4 text-gray-500" />}
        </button>
      </div>

      {/* Nested Tags List */}
      {isExpanded && (
        <div className="bg-gray-50/50">
          {categoryTags.length === 0 ? (
            <div className="px-6 py-3 text-sm text-gray-600 text-center">
              No tags in this category
            </div>
          ) : (
            <div className="space-y-0.5 p-1">
              {categoryTags.map((tag) => {
                const isSelected = selectedTagIds.includes(tag.id);
                return (
                  <label
                    key={tag.id}
                    className="flex items-center gap-3 px-6 py-2 hover:bg-white rounded cursor-pointer transition-colors group"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(e) => handleToggleTag(tag.id, e as unknown as React.MouseEvent)}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: tag.color || category.color }}
                    />
                    <span className="text-sm text-gray-700 flex-1 font-medium">
                      {tag.name}
                    </span>
                    {showUsageCount && tag.usage_count !== undefined && (
                      <span className="text-xs tabular-nums text-gray-600">
                        {tag.usage_count.toLocaleString()}
                      </span>
                    )}
                    {isSelected && (
                      <Check className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
