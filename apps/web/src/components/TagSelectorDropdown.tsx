/** A button with a floating list of tags, to choose several and add them at once. */

import { Plus } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Floating } from '@/components/ui/Floating';
import { SearchField } from '@/components/ui/SearchField';
import { useMemo, useRef, useState } from 'react';
import type { Tag as TagType, TagCategory } from '../lib/data-management-client';
import { filterCategoriesBySearch } from '../lib/tag-utils';
import { cn } from '../lib/utils';
import CategoryGroup from './CategoryGroup';

export interface TagSelectorDropdownProps {
  // Core functionality
  tags: TagType[];
  categories?: TagCategory[];
  excludeTagIds?: string[];
  onAddTags: (tagIds: string[]) => void;

  // UI customization
  buttonText?: string;
  placeholder?: string;
  disabled?: boolean;

  // Optional features
  showUsageCount?: boolean;
  isSubmitting?: boolean;
  showCategoryGrouping?: boolean;
}

export default function TagSelectorDropdown({
  tags,
  categories,
  excludeTagIds = [],
  onAddTags,
  buttonText = 'Add Tags',
  placeholder = 'Search tags...',
  disabled = false,
  showUsageCount = false,
  isSubmitting = false,
  showCategoryGrouping = true,
}: TagSelectorDropdownProps) {
  // State
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [search, setSearch] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);

  // Refs
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Filter categories if category grouping is enabled
  const filteredCategories = useMemo(() => {
    if (!categories || !showCategoryGrouping) return [];

    return filterCategoriesBySearch(categories, search)
      .map((cat) => ({
        ...cat,
        tags: cat.tags?.filter((t) => !excludeTagIds.includes(t.id)) || [],
      }))
      .filter((cat) => cat.tags && cat.tags.length > 0);
  }, [categories, showCategoryGrouping, search, excludeTagIds]);

  // Legacy: Filter and sort available tags (when not using categories)
  const availableTags = useMemo(() => {
    if (categories && showCategoryGrouping) return [];

    // Exclude already-attached tags
    let filtered =
      excludeTagIds.length > 0 ? tags.filter((tag) => !excludeTagIds.includes(tag.id)) : tags;

    // Apply search filter
    if (search.trim()) {
      const searchLower = search.toLowerCase();
      filtered = filtered.filter((tag) => tag.name.toLowerCase().includes(searchLower));
    }

    // Sort by usage_count (descending), then alphabetically
    return filtered.sort((a, b) => {
      if (a.usage_count != null && b.usage_count != null) {
        if (a.usage_count !== b.usage_count) {
          return b.usage_count - a.usage_count;
        }
      }
      return a.name.localeCompare(b.name);
    });
  }, [tags, excludeTagIds, search, categories, showCategoryGrouping]);

  // Handlers
  const handleClose = () => {
    setAnchor(null);
    setSearch('');
    setSelectedTagIds([]);
  };

  const handleToggleTag = (tagId: string) => {
    setSelectedTagIds(prev =>
      prev.includes(tagId)
        ? prev.filter(id => id !== tagId)
        : [...prev, tagId]
    );
  };

  const handleSelectAllInCategory = (categoryId: string) => {
    const category = filteredCategories.find((c) => c.id === categoryId);
    if (!category?.tags) return;

    const categoryTagIds = category.tags.map((t) => t.id);
    const allSelected = categoryTagIds.every((id) => selectedTagIds.includes(id));

    setSelectedTagIds((prev) =>
      allSelected
        ? prev.filter((id) => !categoryTagIds.includes(id))
        : [...new Set([...prev, ...categoryTagIds])]
    );
  };

  const handleAddTags = () => {
    if (selectedTagIds.length === 0) return;

    onAddTags(selectedTagIds);
    handleClose();
  };

  const isGrouped = !!categories && showCategoryGrouping;
  const isEmpty = isGrouped ? filteredCategories.length === 0 : availableTags.length === 0;

  return (
    <>
      <Button ref={buttonRef} type="button" variant="ghost" size="sm" className="-mr-3" onClick={() => (anchor ? handleClose() : setAnchor(buttonRef.current))} disabled={disabled} isLoading={isSubmitting} aria-haspopup="dialog" aria-expanded={anchor !== null}>
        {isSubmitting ? (
          'Adding...'
        ) : (
          <>
            <Plus />
            {buttonText}
          </>
        )}
      </Button>

      {anchor && (
        <Floating anchor={anchor} onClose={handleClose} role="dialog" aria-label={buttonText} className="w-70">
          <div className="shrink-0 border-b border-rule p-2">
            <SearchField label={placeholder} value={search} onChange={setSearch} className="block" />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {isEmpty ? (
              <div className="px-3 py-6 text-center text-sm text-gray-600">
                {search.trim() ? (
                  <>
                    <p>No tags match &quot;{search}&quot;</p>
                    <button type="button" onClick={() => setSearch('')} className="mt-1.5 rounded-xs text-xs font-medium text-brand-700 hover:underline">
                      Clear search
                    </button>
                  </>
                ) : (
                  <p>{excludeTagIds.length > 0 && tags.length > 0 ? 'All tags already added' : 'No tags available'}</p>
                )}
              </div>
            ) : isGrouped ? (
              <div className="divide-y divide-rule">
                {filteredCategories.map((category) => (
                  <CategoryGroup
                    key={category.id}
                    category={category}
                    selectedTagIds={selectedTagIds}
                    onToggleTag={handleToggleTag}
                    onSelectAll={handleSelectAllInCategory}
                    showUsageCount={showUsageCount}
                    isForcedOpen={search.trim() !== ''}
                  />
                ))}
              </div>
            ) : (
              availableTags.map((tag) => {
                const isSelected = selectedTagIds.includes(tag.id);
                return (
                  <label key={tag.id} className={cn('flex h-8 cursor-pointer items-center gap-2.5 px-3 transition-colors', isSelected ? 'bg-brand-50' : 'hover:bg-band')}>
                    <input type="checkbox" checked={isSelected} onChange={() => handleToggleTag(tag.id)} className="size-4 shrink-0 accent-brand-600" />
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: tag.color }} />
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-900" title={tag.name}>
                      {tag.name}
                    </span>
                    {showUsageCount && tag.usage_count != null && <span className="type-figure text-gray-600">{tag.usage_count.toLocaleString()}</span>}
                  </label>
                );
              })
            )}
          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-rule bg-band p-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleClose}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAddTags} disabled={selectedTagIds.length === 0}>
              Add {selectedTagIds.length > 0 && `(${selectedTagIds.length})`}
            </Button>
          </div>
        </Floating>
      )}
    </>
  );
}
