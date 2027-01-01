/** A button with a floating list of tags, to choose several and add them at once. */

import { Plus } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { SearchField } from '@/components/ui/SearchField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

interface DropdownPosition {
  top: number;
  left: number;
  width: number;
  showAbove: boolean;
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
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [dropdownPosition, setDropdownPosition] = useState<DropdownPosition | null>(null);

  // Refs
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Calculate dropdown position with smart flip logic
  const calculatePosition = (): DropdownPosition | null => {
    if (!buttonRef.current) return null;

    const buttonRect = buttonRef.current.getBoundingClientRect();
    const dropdownHeight = 320; // Estimated max height

    // Default: show below
    let top = buttonRect.bottom + 4;
    let showAbove = false;

    // Check if dropdown would go off-screen at bottom
    if (top + dropdownHeight > window.innerHeight) {
      const spaceAbove = buttonRect.top;
      const spaceBelow = window.innerHeight - buttonRect.bottom;

      if (spaceAbove > spaceBelow) {
        // Flip to above
        top = buttonRect.top - dropdownHeight - 4;
        showAbove = true;
      }
    }

    // Horizontal positioning with edge detection
    let left = buttonRect.left;
    const dropdownWidth = Math.max(buttonRect.width, 280);

    // Check right edge
    if (left + dropdownWidth > window.innerWidth) {
      left = window.innerWidth - dropdownWidth - 8;
    }

    // Check left edge
    if (left < 8) {
      left = 8;
    }

    return { top, left, width: dropdownWidth, showAbove };
  };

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
  const handleToggle = () => {
    if (disabled || isSubmitting) return;

    if (!isOpen) {
      const position = calculatePosition();
      if (position) {
        setDropdownPosition(position);
        setIsOpen(true);
      }
    } else {
      handleClose();
    }
  };

  const handleClose = () => {
    setIsOpen(false);
    setSearch('');
    setSelectedTagIds([]);
    setDropdownPosition(null);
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

  // Auto-focus search input when dropdown opens
  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [isOpen]);

  // Update position on resize/scroll
  useEffect(() => {
    if (!isOpen) return;

    const updatePosition = () => {
      const newPosition = calculatePosition();
      if (newPosition) {
        setDropdownPosition(newPosition);
      }
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen]);

  // Click outside to close
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node)
      ) {
        handleClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Escape key to close
  useEffect(() => {
    if (!isOpen) return;

    const handleEscape = (e: KeyboardEvent) => {
      // The first one empties the search
      if (e.key === 'Escape' && !e.defaultPrevented) {
        handleClose();
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isOpen]);

  const isGrouped = !!categories && showCategoryGrouping;
  const isEmpty = isGrouped ? filteredCategories.length === 0 : availableTags.length === 0;

  return (
    <>
      <Button ref={buttonRef} type="button" variant="ghost" size="sm" className="-mr-3" onClick={handleToggle} disabled={disabled} isLoading={isSubmitting} aria-expanded={isOpen}>
        {isSubmitting ? (
          'Adding...'
        ) : (
          <>
            <Plus />
            {buttonText}
          </>
        )}
      </Button>

      {isOpen &&
        dropdownPosition &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{ top: dropdownPosition.top, left: dropdownPosition.left, width: dropdownPosition.width }}
            className="fixed z-[9999] overflow-hidden rounded-xs border border-rule bg-white shadow-xl"
          >
            <div className="border-b border-rule p-2">
              <SearchField ref={searchInputRef} label={placeholder} value={search} onChange={setSearch} className="block" />
            </div>

            <div className="max-h-64 overflow-y-auto">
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

            <div className="flex justify-end gap-2 border-t border-rule bg-band p-2">
              <Button type="button" variant="ghost" size="sm" onClick={handleClose}>
                Cancel
              </Button>
              <Button type="button" size="sm" onClick={handleAddTags} disabled={selectedTagIds.length === 0}>
                Add {selectedTagIds.length > 0 && `(${selectedTagIds.length})`}
              </Button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
