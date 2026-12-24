/** Which tag each class of a model becomes. By default a class becomes a tag with its own name. */

import { ColorField } from '@/components/ui/ColorField';
import type { UncategorizedClassConfig } from '@/lib/classification-client';
import type { TagCategory } from '@/lib/data-management-client';
import type { MappingTarget, useLabelMapping } from './useLabelMapping';

const TARGETS: { id: MappingTarget; name: string }[] = [
  { id: 'none', name: 'Tags without a group' },
  { id: 'existing', name: 'Tags of a group' },
  { id: 'create', name: 'Tags of a new group' },
];

interface LabelMappingProps {
  mapping: ReturnType<typeof useLabelMapping>;
  categories: TagCategory[];
}

export function LabelMapping({ mapping, categories }: LabelMappingProps) {
  const { classes, target, uncategorized, categoryId, categoryTags, category, newTags } = mapping;
  const looseTags = categories.find(({ name }) => name === 'uncategorized')?.tags ?? [];
  const labels = categories.filter(({ name }) => name !== 'uncategorized');
  const labelTags = categories.find(({ id }) => id === categoryId)?.tags ?? [];

  const control = (name: string) => {
    if (target === 'create') {
      return (
        <input aria-label={`Tag for ${name}`} value={newTags[name] ?? name} onChange={(event) => mapping.setNewTags((previous) => ({ ...previous, [name]: event.target.value }))} className="field py-1.5 text-sm" />
      );
    }
    if (target === 'existing') {
      return (
        <select aria-label={`Tag for ${name}`} value={categoryTags[name] ?? ''} onChange={(event) => mapping.setCategoryTags((previous) => ({ ...previous, [name]: event.target.value }))} className="field py-1.5 text-sm">
          <option value="">No tag</option>
          {labelTags.map((tag) => (
            <option key={tag.id} value={tag.id}>{tag.name}</option>
          ))}
        </select>
      );
    }
    const choice = uncategorized[name] ?? { action: 'create', tagName: name };
    const set = (next: UncategorizedClassConfig) => mapping.setUncategorized((previous) => ({ ...previous, [name]: next }));
    return (
      <div className="flex gap-2">
        <select
          aria-label={`New or existing tag for ${name}`}
          value={choice.action}
          onChange={(event) => set(event.target.value === 'create' ? { action: 'create', tagName: name } : { action: 'existing' })}
          className="field w-auto py-1.5 text-sm"
        >
          <option value="create">New tag</option>
          {looseTags.length > 0 && <option value="existing">Existing tag</option>}
        </select>
        {choice.action === 'create' ? (
          <input aria-label={`Name of the tag for ${name}`} value={choice.tagName ?? ''} placeholder={name} onChange={(event) => set({ action: 'create', tagName: event.target.value })} className="field py-1.5 text-sm" />
        ) : (
          <select aria-label={`Tag for ${name}`} value={choice.existingTagId ?? ''} onChange={(event) => set({ action: 'existing', existingTagId: event.target.value })} className="field py-1.5 text-sm">
            <option value="">Choose a tag</option>
            {looseTags.map((tag) => (
              <option key={tag.id} value={tag.id}>{tag.name}</option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
        <legend className="mb-2 text-sm font-medium text-gray-800">The classes become</legend>
        {TARGETS.map(({ id, name }) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 text-sm text-gray-800">
            <input type="radio" name="tag-target" checked={target === id} onChange={() => mapping.setTarget(id)} className="h-4 w-4 accent-emerald-600" />
            {name}
          </label>
        ))}
      </fieldset>

      {target === 'existing' && (
        <select
          aria-label="Tag group"
          value={categoryId}
          onChange={(event) => {
            mapping.setCategoryId(event.target.value);
            mapping.setCategoryTags({});
          }}
          className="field text-sm"
        >
          <option value="">Choose a tag group</option>
          {labels.map((label) => (
            <option key={label.id} value={label.id ?? ''}>{label.display_name || label.name}</option>
          ))}
        </select>
      )}
      {target === 'create' && (
        <div className="flex gap-2">
          <input aria-label="Name of the new tag group" value={category.name} onChange={(event) => mapping.setCategory({ ...category, name: event.target.value })} className="field text-sm" />
          <ColorField value={category.color} onChange={(color) => mapping.setCategory({ ...category, color })} label="Colour of the new tag group" />
        </div>
      )}

      {(target !== 'existing' || categoryId) && (
        <ul className="max-h-60 space-y-2 overflow-y-auto pr-1">
          {classes.map((name) => (
            <li key={name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-center gap-3">
              <span className="truncate text-sm text-gray-800" title={name}>{name}</span>
              {control(name)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
