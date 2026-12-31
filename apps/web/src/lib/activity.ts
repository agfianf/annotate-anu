/** How many annotations were made on each of the last days, by the user and by everybody else in their projects. */

import { queryOptions } from '@tanstack/react-query';
import apiClient from './api-client';
import type { DayCount } from './home-figures';

export const ACTIVITY_WEEKS = 12;

/** Whether the server is older than this address: it takes "activity" for the number of a project. */
export const isWithoutActivity = (error: unknown) => {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 404 || status === 422;
};

/** The key names the user, because the answer tells their annotations from those of others. It is asked only once, because an older server has no such address. */
export const activityQuery = (userId: string | undefined) =>
  queryOptions({
    queryKey: ['projects', 'activity', userId],
    queryFn: async () => {
      const { data } = await apiClient.get<{ data: DayCount[] }>('/api/v1/projects/activity', {
        params: { days: ACTIVITY_WEEKS * 7, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      if (!Array.isArray(data?.data) || data.data.length === 0) throw new Error('The server did not send any days');
      return data.data;
    },
    enabled: !!userId,
    staleTime: 60_000,
    retry: false,
  });
