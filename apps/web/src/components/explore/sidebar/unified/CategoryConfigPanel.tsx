import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronRight, X } from '@/components/ui/icons';
import type { TagCategory } from '@/lib/data-management-client';
import { cn } from '@/lib/utils';
import { BatchTagCreation } from './BatchTagCreation';
import { NameColorForm } from './NameColorForm';

interface CategoryConfigPanelProps {
  categoryId: string;
  category: TagCategory;
  projectId: string;
  onUpdate: (data: { name?: string; color?: string }) => Promise<unknown>;
  onClose: () => void;
  /** Gives back the tags that could not be created. */
  onCreateTags: (tags: Array<{ name: string; color: string }>) => Promise<Array<{ name: string; color: string }>>;
}

function Part({ title, isOpen, onToggle, children }: { title: string; isOpen: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div>
      <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex h-8 w-full items-center gap-2 px-3 text-xs font-medium text-gray-700 transition-colors hover:text-gray-900 focus-visible:-outline-offset-2">
        <ChevronRight className={cn('size-3.5 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', isOpen && 'rotate-90')} />
        {title}
      </button>
      {isOpen && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}

export function CategoryConfigPanel({ category, onUpdate, onClose, onCreateTags }: CategoryConfigPanelProps) {
  const [isEditOpen, setIsEditOpen] = useState(true);
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const currentName = category.display_name || category.name;

  const save = async (name: string, color: string) => {
    const changes = { ...(name !== currentName && { name }), ...(color !== category.color && { color }) };
    if (Object.keys(changes).length > 0) await onUpdate(changes);
    setIsEditing(false);
  };

  const createTags = async (tags: Array<{ name: string; color: string }>) => {
    const failed = await onCreateTags(tags);
    if (!failed.length) setIsBatchOpen(false);
    return failed;
  };

  return (
    <div className="divide-y divide-rule border-y border-rule bg-band">
      <div className="flex h-8 items-center justify-between pl-3 pr-2">
        <h3 className="text-xs font-semibold text-gray-900">Category Configuration</h3>
        <button type="button" onClick={onClose} className="grid size-6 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900" aria-label="Close configuration" title="Close configuration">
          <X className="size-3.5" />
        </button>
      </div>

      <Part title="Edit Details" isOpen={isEditOpen} onToggle={() => setIsEditOpen(!isEditOpen)}>
        {isEditing ? (
          <NameColorForm label="Category name..." submitText="Save Changes" initialName={currentName} initialColor={category.color} onSubmit={save} onCancel={() => setIsEditing(false)} />
        ) : (
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: category.color }} />
            <span className="min-w-0 flex-1 truncate text-sm text-gray-900" title={currentName}>
              {currentName}
            </span>
            <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>
              Edit Category
            </Button>
          </div>
        )}
      </Part>

      <Part title="Batch Add Tags" isOpen={isBatchOpen} onToggle={() => setIsBatchOpen(!isBatchOpen)}>
        <BatchTagCreation categoryColor={category.color} onSubmit={createTags} onCancel={() => setIsBatchOpen(false)} />
      </Part>
    </div>
  );
}
