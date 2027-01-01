/** Which tags become the classes of an export: those of one category, or classes the user names and fills. */

import { useState } from 'react';
import { Radio } from '@/components/auto-label/Radio';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { Plus, X } from '@/components/ui/icons';
import { SoftTag } from '@/components/ui/SoftTag';
import { Remark } from '@/components/versions/Remark';
import { plural } from '@/lib/format';
import type { ClassificationMappingConfig, TagCategoryForExport } from '@/types/export';
import { ToggleChip } from './ToggleChip';

interface ClassificationMappingUIProps {
  categories: TagCategoryForExport[];
  config?: ClassificationMappingConfig;
  onChange: (config: ClassificationMappingConfig) => void;
}

const nameOf = (category: TagCategoryForExport) => category.display_name || category.name;

export function ClassificationMappingUI({ categories, config, onChange }: ClassificationMappingUIProps) {
  const mode = config?.mode || 'categorized';

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Classes" className="-mx-3 grid sm:grid-cols-2">
        <Radio
          name="export-classes"
          checked={mode === 'categorized'}
          title="The tags of one category"
          detail="Each tag of the category becomes a class"
          onChange={() => onChange({ mode: 'categorized', category_id: config?.category_id })}
        />
        <Radio
          name="export-classes"
          checked={mode === 'free_form'}
          title="My own classes"
          detail="Name each class and choose the tags that belong to it"
          onChange={() => onChange({ mode: 'free_form', class_mapping: config?.class_mapping ?? {} })}
        />
      </div>
      {mode === 'categorized' ? (
        <OneCategory categories={categories} categoryId={config?.category_id} onChange={(category_id) => onChange({ mode: 'categorized', category_id })} />
      ) : (
        <OwnClasses categories={categories} classes={config?.class_mapping ?? {}} onChange={(class_mapping) => onChange({ mode: 'free_form', class_mapping })} />
      )}
    </div>
  );
}

function OneCategory({ categories, categoryId, onChange }: { categories: TagCategoryForExport[]; categoryId: string | undefined; onChange: (id: string) => void }) {
  const chosen = categories.find(({ id }) => id === categoryId);

  if (categories.length === 0) return <Remark tone="warning">This project has no tag categories yet. Close this and create one under Tags in Explore.</Remark>;

  return (
    <>
      <Choice isField label="Tag category" value={categoryId ?? ''} onChange={onChange}>
        <option value="">Choose a category</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {nameOf(category)} ({plural(category.tags.length, 'tag')})
          </option>
        ))}
      </Choice>
      {chosen && (
        <div>
          <p className="mb-2 text-sm text-gray-600">Classes from this category:</p>
          <div className="flex flex-wrap gap-1.5">
            {chosen.tags.map(({ id, name, color }) => (
              <SoftTag key={id} name={name} color={color} title={name} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

type Classes = Record<string, string[]>;

function OwnClasses({ categories, classes, onChange }: { categories: TagCategoryForExport[]; classes: Classes; onChange: (classes: Classes) => void }) {
  const [newName, setNewName] = useState('');
  const tags = categories.flatMap((category) => category.tags.map((tag) => ({ ...tag, title: `${nameOf(category)}: ${tag.name}` })));
  const entries = Object.entries(classes);

  const add = () => {
    const name = newName.trim();
    if (!name || classes[name]) return;
    onChange({ ...classes, [name]: [] });
    setNewName('');
  };

  const remove = (name: string) => onChange(Object.fromEntries(entries.filter(([each]) => each !== name)));

  return (
    <>
      <div className="flex gap-2">
        <input value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && add()} placeholder="Class name" aria-label="Class name" className="field min-w-0 flex-1" />
        <Button type="button" variant="outline" onClick={add} disabled={!newName.trim()}>
          <Plus />
          Add
        </Button>
      </div>

      {entries.length === 0 ? (
        <p className="text-sm text-gray-600">No classes defined yet. Add a class name above.</p>
      ) : (
        <>
          <ul className="divide-y divide-rule border-y border-rule">
            {entries.map(([name, tagIds]) => (
              <li key={name} className="py-3">
                <div className="mb-1 flex items-center justify-between gap-3">
                  <span title={name} className="type-name truncate text-gray-900">
                    {name}
                  </span>
                  <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove the class ${name}`} title="Remove" onClick={() => remove(name)}>
                    <X />
                  </Button>
                </div>
                {tags.length === 0 ? (
                  <p className="text-sm text-gray-600">No tags available</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tag) => {
                      const isChosen = tagIds.includes(tag.id);
                      return (
                        <ToggleChip
                          key={tag.id}
                          name={tag.name}
                          color={tag.color}
                          title={tag.title}
                          isChosen={isChosen}
                          onToggle={() => onChange({ ...classes, [name]: isChosen ? tagIds.filter((id) => id !== tag.id) : [...tagIds, tag.id] })}
                        />
                      );
                    })}
                  </div>
                )}
                {tagIds.length === 0 && tags.length > 0 && <p className="mt-2 text-xs text-gray-600">Click tags above to map them to this class</p>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600">
            {plural(entries.length, 'class', 'classes')} with {plural(Object.values(classes).flat().length, 'tag')}
          </p>
        </>
      )}
    </>
  );
}
