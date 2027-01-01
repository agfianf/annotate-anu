/** What the charts of Explore read. */

import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { analyticsApi } from './analytics-client';
import { filterContractKey, type ImageFilterContract } from './explore-filter-contract';

const HALF_A_MINUTE = 30_000;

const BOARD_KEYS = ['image-board', 'annotation-board', 'image-values'];

/** After something changed that the charts show or that their filters look at. With `filter`, only the charts that have this one set. */
export function refreshBoards(client: QueryClient, projectId: string, filter?: keyof ImageFilterContract): void {
  void client.invalidateQueries({ predicate: ({ queryKey: [board, project, filters] }) => BOARD_KEYS.includes(String(board)) && project === projectId && (!filter || String(filters).includes(`"${filter}"`)) });
}

export const imageBoardQuery = (projectId: string, filters: ImageFilterContract, withPixels: boolean) =>
  queryOptions({
    queryKey: ['image-board', projectId, filterContractKey(filters), withPixels],
    queryFn: ({ signal }) => analyticsApi.getImageBoard(projectId, filters, withPixels, signal),
    staleTime: HALF_A_MINUTE,
  });

export const annotationBoardQuery = (projectId: string, filters: ImageFilterContract) =>
  queryOptions({
    queryKey: ['annotation-board', projectId, filterContractKey(filters)],
    queryFn: ({ signal }) => analyticsApi.getAnnotationBoard(projectId, filters, signal),
    staleTime: HALF_A_MINUTE,
  });

export const imageValuesQuery = (projectId: string, imageIds: string[]) =>
  queryOptions({
    queryKey: ['image-values', projectId, imageIds],
    queryFn: ({ signal }) => analyticsApi.getImageValues(projectId, imageIds, signal),
    staleTime: 5 * 60_000,
  });
