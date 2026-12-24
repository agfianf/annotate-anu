/** The choices behind `LabelMapping`, and the shape the API wants them in. */

import { useState } from 'react';
import type { LabelMappingConfig, UncategorizedClassConfig } from '@/lib/classification-client';

export type MappingTarget = 'none' | 'existing' | 'create';

export function useLabelMapping(classes: string[]) {
  const [target, setTarget] = useState<MappingTarget>('none');
  const [uncategorized, setUncategorized] = useState<Record<string, UncategorizedClassConfig>>({});
  const [categoryId, setCategoryId] = useState('');
  const [categoryTags, setCategoryTags] = useState<Record<string, string>>({});
  const [category, setCategory] = useState({ name: 'AI predictions', color: '#078058' });
  const [newTags, setNewTags] = useState<Record<string, string>>({});

  const entries = <T,>(value: (name: string) => T): Record<string, T> => Object.fromEntries(classes.map((name) => [name, value(name)]));

  const config = (): LabelMappingConfig =>
    target === 'none'
      ? { mode: 'uncategorized', uncategorized: entries((name) => uncategorized[name] ?? { action: 'create', tagName: name }) }
      : target === 'existing'
        ? { mode: 'categorized', categoryMode: 'existing', existingCategoryId: categoryId, existingCategoryTagMapping: categoryTags }
        : { mode: 'categorized', categoryMode: 'create', newCategory: { ...category, tagNames: entries((name) => newTags[name]?.trim() || name) } };

  /** What is still missing, in words for the person. */
  const problem =
    target === 'existing' && !categoryId
      ? 'Choose a tag group for the tags.'
      : target === 'create' && !category.name.trim()
        ? 'Name the new tag group.'
        : target === 'none' && Object.values(uncategorized).some(({ action, existingTagId }) => action === 'existing' && !existingTagId)
          ? 'Choose a tag for each class.'
          : undefined;

  return { classes, target, setTarget, uncategorized, setUncategorized, categoryId, setCategoryId, categoryTags, setCategoryTags, category, setCategory, newTags, setNewTags, config, problem };
}
