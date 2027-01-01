/** What an export started from the gallery can cover. Each scope is a complete filter that the server resolves when the export runs. */

import type { ExportScope } from '@/components/export';
import { filterContractToSnapshot, type ImageFilterContract } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';

type WithoutEnd<Key> = Key extends `${infer Name}_${'min' | 'max'}` ? Name : Key;

/** Every filter needs a name here: one without is left out of the label, and alone it offers no export of the matching images. How several tags combine is no filter of its own. */
type FilterName = WithoutEnd<Exclude<keyof ImageFilterContract, 'include_match_mode' | 'exclude_match_mode'>>;

const FILTER_NAMES: Record<FilterName, string> = {
  search: 'file name', tag_ids: 'tags', excluded_tag_ids: 'excluded tags', labels: 'labels', task_ids: 'tasks', job_id: 'job',
  is_annotated: 'annotated', has_suggestions: 'open suggestions', review: 'review', width: 'width', height: 'height', longer_side: 'longer side', aspect_ratio: 'aspect ratio', file_size: 'file size',
  filepath_pattern: 'path', filepath_paths: 'path', image_uids: 'chosen images', quality: 'quality',
  sharpness: 'sharpness', brightness: 'brightness', contrast: 'contrast', uniqueness: 'uniqueness', red: 'red',
  green: 'green', blue: 'blue', issues: 'quality issues', formats: 'file format', channels: 'channels', object_count: 'object count', bbox_count: 'box count',
  polygon_count: 'polygon count', labels_together: 'labels together', laplacian: 'sharpness', colorfulness: 'colorfulness', warmth: 'color',
  box_region: 'place of the boxes', box_size: 'box size', box_ratio: 'box shape', box_width: 'box width', box_height: 'box height',
  polygon_region: 'place of the polygons', polygon_size: 'polygon size', polygon_points: 'polygon points', polygon_fill: 'polygon fill',
  object_size: 'object size', object_red: 'red of the objects', object_green: 'green of the objects', object_blue: 'blue of the objects',
  object_brightness: 'object brightness', object_contrast: 'object contrast', object_laplacian: 'object sharpness',
  object_colorfulness: 'object colorfulness', object_warmth: 'object color',
};

export function exportScopes(filters: ImageFilterContract, selectedImageIds: ReadonlySet<string>): ExportScope[] {
  const names = new Set(
    Object.keys(filters)
      .map((key) => FILTER_NAMES[key.replace(/_(min|max)$/, '') as FilterName])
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
