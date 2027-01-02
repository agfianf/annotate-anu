/** Filters of Explore that somebody saved under a name, for everybody in the project. */

import { queryOptions } from '@tanstack/react-query';
import type { FilterSnapshot } from '@/types/export';
import apiClient from './api-client';
import { filterContractToSnapshot, type ImageFilterContract } from './explore-filter-contract';

export interface SavedFilter {
  id: string;
  name: string;
  description: string | null;
  /** The same fields as the recipe of an export. Those that filter nothing are null. */
  filter_config: FilterSnapshot;
}

/** As long as the server takes. */
export const LONGEST_FILTER_NAME = 255;

const at = (projectId: number | string) => `/api/v1/projects/${projectId}/saved-filters`;

export const savedFiltersKey = (projectId: number | string) => ['project', String(projectId), 'saved-filters'] as const;
export const savedFiltersQuery = (projectId: number | string) =>
  queryOptions({ queryKey: savedFiltersKey(projectId), queryFn: async () => (await apiClient.get<{ data: SavedFilter[] }>(at(projectId))).data.data, staleTime: 10_000 });

/** Takes an annotator. A name that the project has already is refused. */
export const saveFilter = async (projectId: number | string, name: string, filters: ImageFilterContract) =>
  (await apiClient.post<{ data: SavedFilter }>(at(projectId), { name, filter_config: filterContractToSnapshot(filters) })).data.data;
/** Takes a maintainer. */
export const deleteFilter = (projectId: number | string, id: string) => apiClient.delete(`${at(projectId)}/${id}`);
