/** Filters of Explore that somebody saved under a name, for everybody in the project. */

import { queryOptions } from '@tanstack/react-query';
import type { FilterSnapshot } from '@/types/export';
import apiClient from './api-client';

export interface SavedFilter {
  id: string;
  name: string;
  description: string | null;
  /** The same fields as the recipe of an export. Those that filter nothing are null. */
  filter_config: FilterSnapshot;
}

export const savedFiltersQuery = (projectId: number | string) =>
  queryOptions({
    queryKey: ['project', String(projectId), 'saved-filters'],
    queryFn: async () => (await apiClient.get<{ data: SavedFilter[] }>(`/api/v1/projects/${projectId}/saved-filters`)).data.data,
    staleTime: 10_000,
  });
