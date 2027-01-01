/** What an export started from the gallery can cover. Each scope is a complete filter that the server resolves when the export runs. */

import type { ExportScope } from '@/components/export';
import { filterContractToSnapshot, type ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';

const FILTER_NAMES: Record<string, string> = {
  search: 'file name', tag_ids: 'tags', excluded_tag_ids: 'excluded tags', labels: 'labels', task_ids: 'tasks', job_id: 'job',
  is_annotated: 'annotated', has_suggestions: 'open suggestions', review: 'review', width: 'width', height: 'height', aspect_ratio: 'aspect ratio', file_size: 'file size',
  filepath_pattern: 'path', filepath_paths: 'path', image_uids: 'chosen images', quality: 'quality',
  sharpness: 'sharpness', brightness: 'brightness', contrast: 'contrast', uniqueness: 'uniqueness', red: 'red',
  green: 'green', blue: 'blue', issues: 'quality issues', object_count: 'object count', bbox_count: 'box count',
  polygon_count: 'polygon count',
};

export function exportScopes(filters: ImageFilterContract, selectedImageIds: ReadonlySet<string>): ExportScope[] {
  const names = new Set(
    Object.keys(filters)
      .map((key) => FILTER_NAMES[key.replace(/_(min|max)$/, '')])
      .filter(Boolean)
  );
  const scopes: ExportScope[] = [];
  if (selectedImageIds.size > 0) {
    scopes.push({
      id: 'selected',
      label: `The ${plural(selectedImageIds.size, 'image')} you selected`,
      filters: filterContractToSnapshot({ ...filters, image_uids: [...selectedImageIds] }),
    });
  }
  if (names.size > 0) {
    scopes.push({ id: 'matching', label: `Images that match the filters (${[...names].join(', ')})`, filters: filterContractToSnapshot(filters) });
  }
  scopes.push({ id: 'all', label: 'All images of the project', filters: {} });
  return scopes;
}
