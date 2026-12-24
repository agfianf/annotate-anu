/** Picks tags to put on the selected images, or to take off them. */

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import CategoryGroup from '@/components/CategoryGroup';
import { Button } from '@/components/ui/button';
import { Plus, Search, Tag as TagIcon } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { tagCategoriesApi, type Tag } from '@/lib/data-management-client';
import { filterCategoriesBySearch } from '@/lib/tag-utils';
import { plural } from '@/lib/format';

interface TagPickerDialogProps {
  projectId: string;
  mode: 'add' | 'remove';
  /** Which images are meant, such as "3 images selected". */
  scope: string;
  /** With "remove": the tags found on the selected images. */
  presentTags?: Tag[];
  isPending: boolean;
  onSubmit: (tagIds: string[]) => void;
  onCreateTag?: () => void;
  onClose: () => void;
}

export function TagPickerDialog({ projectId, mode, scope, presentTags, isPending, onSubmit, onCreateTag, onClose }: TagPickerDialogProps) {
  const [search, setSearch] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const { data: allCategories, isPending: isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['tag-categories', projectId],
    queryFn: () => tagCategoriesApi.list(Number(projectId), { include_tags: true }),
  });

  const categories = useMemo(() => {
    if (!allCategories) return [];
    if (!presentTags) return allCategories.filter((category) => category.tags?.length);
    const present = new Set(presentTags.map((tag) => tag.id));
    return allCategories
      .map((category) => ({ ...category, tags: category.tags?.filter((tag) => present.has(tag.id)) ?? [] }))
      .filter((category) => category.tags.length > 0);
  }, [allCategories, presentTags]);
  const shown = useMemo(() => filterCategoriesBySearch(categories, search), [categories, search]);

  const toggleTag = (tagId: string) =>
    setSelectedTagIds((ids) => (ids.includes(tagId) ? ids.filter((id) => id !== tagId) : [...ids, tagId]));

  const toggleCategory = (categoryId: string) => {
    const ids = shown.find((category) => category.id === categoryId)?.tags?.map((tag) => tag.id) ?? [];
    const areAllSelected = ids.every((id) => selectedTagIds.includes(id));
    setSelectedTagIds((previous) =>
      areAllSelected ? previous.filter((id) => !ids.includes(id)) : [...new Set([...previous, ...ids])]
    );
  };

  const verb = mode === 'add' ? 'Add' : 'Remove';
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={mode === 'add' ? 'Add tags' : 'Remove tags'}
      description={scope}
      maxWidth="lg"
      footer={
        <>
          {mode === 'add' && onCreateTag && (
            <Button variant="ghost" onClick={onCreateTag} className="mr-auto">
              <Plus />
              New tag
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={mode === 'remove' ? 'destructive' : 'default'}
            disabled={selectedTagIds.length === 0}
            isLoading={isPending}
            onClick={() => onSubmit(selectedTagIds)}
          >
            {selectedTagIds.length > 0 ? `${verb} ${plural(selectedTagIds.length, 'tag')}` : `${verb} tags`}
          </Button>
        </>
      }
    >
      {error ? (
        <ErrorState title="Could not load the tags" error={error} onRetry={() => refetch()} isRetrying={isFetching} className="py-6" />
      ) : isLoading ? (
        <div className="space-y-2" role="status" aria-label="Loading tags">
          {[0, 1, 2].map((row) => (
            <div key={row} className="skeleton h-10" />
          ))}
        </div>
      ) : categories.length === 0 ? (
        <EmptyState
          icon={TagIcon}
          title={mode === 'add' ? 'This project has no tags yet' : 'These images carry no tags'}
          className="py-6"
          action={mode === 'add' && onCreateTag ? <Button onClick={onCreateTag}><Plus />Create the first tag</Button> : undefined}
        >
          {mode === 'add' ? 'Tags group images, for example by quality or by scene.' : undefined}
        </EmptyState>
      ) : (
        <div className="even-borders space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search tags"
              placeholder="Search tags"
              className="field pl-9"
            />
          </div>
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-600">No tag is called &quot;{search}&quot;.</p>
          ) : (
            <div className="space-y-2">
              {shown.map((category) => (
                <CategoryGroup
                  key={category.id}
                  category={category}
                  selectedTagIds={selectedTagIds}
                  onToggleTag={toggleTag}
                  onSelectAll={toggleCategory}
                  showUsageCount={mode === 'add'}
                  isForcedOpen={search.trim() !== ''}
                  isDefaultExpanded={shown.length <= 3 || category.name.toLowerCase() === 'uncategorized'}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
