/** Which tag each class of a model becomes. By default a class becomes a tag with its own name. */

import { Choice } from '@/components/ui/Choice';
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
        <input aria-label={`Tag for ${name}`} value={newTags[name] ?? name} onChange={(event) => mapping.setNewTags((previous) => ({ ...previous, [name]: event.target.value }))} className="field" />
      );
    }
    if (target === 'existing') {
      return (
        <Choice
          isWide label={`Tag for ${name}`} search="Find a tag" value={categoryTags[name] ?? ''} onChange={(tagId) => mapping.setCategoryTags((previous) => ({ ...previous, [name]: tagId }))}
          options={[{ value: '', name: 'No tag' }, ...labelTags.map((tag) => ({ value: tag.id, name: tag.name, color: tag.color }))]}
        />
      );
    }
    const choice = uncategorized[name] ?? { action: 'create', tagName: name };
    const set = (next: UncategorizedClassConfig) => mapping.setUncategorized((previous) => ({ ...previous, [name]: next }));
    return (
      <div className="flex gap-2">
        <Choice
          label={`New or existing tag for ${name}`}
          value={choice.action}
          onChange={(action) => set(action === 'create' ? { action: 'create', tagName: name } : { action: 'existing' })}
          className="shrink-0"
          options={[{ value: 'create', name: 'New tag' }, ...(looseTags.length > 0 ? [{ value: 'existing', name: 'Existing tag' }] : [])]}
        />
        {choice.action === 'create' ? (
          <input aria-label={`Name of the tag for ${name}`} value={choice.tagName ?? ''} placeholder={name} onChange={(event) => set({ action: 'create', tagName: event.target.value })} className="field" />
        ) : (
          <Choice
            isWide label={`Tag for ${name}`} search="Find a tag" placeholder="Choose a tag" value={choice.existingTagId ?? ''} onChange={(existingTagId) => set({ action: 'existing', existingTagId })}
            options={looseTags.map((tag) => ({ value: tag.id, name: tag.name, color: tag.color }))}
          />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
        <legend className="mb-2 text-sm font-medium text-gray-900">The classes become</legend>
        {TARGETS.map(({ id, name }) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 text-sm text-gray-900">
            <input type="radio" name="tag-target" checked={target === id} onChange={() => mapping.setTarget(id)} className="size-4 accent-brand-600" />
            {name}
          </label>
        ))}
      </fieldset>

      {target === 'existing' && (
        <Choice
          isWide
          label="Tag group"
          placeholder="Choose a tag group"
          value={categoryId}
          onChange={(id) => {
            mapping.setCategoryId(id);
            mapping.setCategoryTags({});
          }}
          options={labels.map((label) => ({ value: label.id ?? '', name: label.display_name || label.name, color: label.color }))}
        />
      )}
      {target === 'create' && (
        <div className="flex gap-2">
          <input aria-label="Name of the new tag group" value={category.name} onChange={(event) => mapping.setCategory({ ...category, name: event.target.value })} className="field" />
          <ColorField value={category.color} onChange={(color) => mapping.setCategory({ ...category, color })} label="Colour of the new tag group" />
        </div>
      )}

      {(target !== 'existing' || categoryId) && (
        <ul className="max-h-60 space-y-2 overflow-y-auto pr-1">
          {classes.map((name) => (
            <li key={name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-center gap-3">
              <span className="truncate text-sm text-gray-900" title={name}>{name}</span>
              {control(name)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
