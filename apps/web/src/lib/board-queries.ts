/** What the charts of Explore read. */

import { queryOptions } from '@tanstack/react-query';
import { analyticsApi } from './analytics-client';
import { filterContractKey, type ImageFilterContract } from './explore-filter-contract';

const HALF_A_MINUTE = 30_000;

/** Everything the charts read, after something changed that they show. */
export const BOARD_KEYS = ['image-board', 'annotation-board', 'image-values'];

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
