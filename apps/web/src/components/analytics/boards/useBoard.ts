/** The numbers of a board for the images in view, and for all images of the project to compare with. */

import { useQuery, type QueryKey, type UseQueryOptions } from '@tanstack/react-query';
import { hasAnyFilter, type ImageFilterContract } from '@/lib/explore-filter-contract';
import { keepWithin } from '@/lib/keep-within';

const EVERYTHING: ImageFilterContract = {};

export function useBoard<Data, Key extends QueryKey>(
  projectId: string,
  filters: ImageFilterContract,
  isActive: boolean,
  query: (filters: ImageFilterContract) => UseQueryOptions<Data, Error, Data, Key>
) {
  const isFiltered = hasAnyFilter(filters);
  const shared = { enabled: isActive, refetchOnMount: 'always', placeholderData: keepWithin(projectId) } as Partial<UseQueryOptions<Data, Error, Data, Key>>;
  const inView = useQuery({ ...query(isFiltered ? filters : EVERYTHING), ...shared });
  // Without filters it is the same entry, so nothing is asked twice
  const everything = useQuery({ ...query(EVERYTHING), ...shared });
  const failed = [inView, everything].find((asked) => asked.error && (asked.isPlaceholderData || !asked.data));
  return {
    board: inView.data as Data | undefined,
    all: everything.data as Data | undefined,
    isFiltered,
    isUpdating: inView.isPlaceholderData,
    /** Not when numbers that are right could only not be read again. */
    error: failed?.error ?? null,
    retry: () => void failed?.refetch(),
    isRetrying: !!failed?.isFetching,
  };
}
