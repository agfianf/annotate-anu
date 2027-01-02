/** Who did what in a project. Work on annotations comes as one entry for a person, a job and a day. */

import { infiniteQueryOptions } from '@tanstack/react-query';
import apiClient from './api-client';

export type HistoryKind = 'work' | 'annotations' | 'data';

export interface HistoryEntry {
  id: string;
  at: string;
  kind: HistoryKind;
  /** Null for somebody who was deleted. */
  actor: { id: string | null; name: string } | null;
  is_me: boolean;
  /** What it is about: task, job, label, image, set, version, member, project, export or cvat_import. */
  entity: 'task' | 'job' | 'label' | 'images' | 'set' | 'version' | 'member' | 'project' | 'export' | 'import';
  /** created, renamed, changed, deleted, archived, restored, assigned, unassigned, started, sent, approved, returned, added, removed, annotated, completed, failed */
  action: string;
  /** Its name when it happened. A job has the name of its task here. */
  name: string | null;
  task_id: number | null;
  job: { id: number; number: number } | null;
  /** It is still there, so a link to it works. */
  exists: boolean;
  /** What belongs to the action: `to` and `from` of a new name, a role or an assignee, `reason` of a return, `count` of images or jobs. */
  detail: { from?: string | null; to?: string | null; reason?: string | null; count?: number | null; jobs?: number | null };
  /** Of `annotated`. Null when the user may not see how much somebody else did. */
  work: { created: number; changed: number; deleted: number } | null;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  /** For the next page, null at the end. */
  next: string | null;
}

export const historyQuery = (projectId: number | string, filter: { kind?: HistoryKind; mine?: boolean } = {}, limit = 30) =>
  infiniteQueryOptions({
    queryKey: ['project', String(projectId), 'history', filter, limit],
    queryFn: async ({ pageParam }) => {
      const { data } = await apiClient.get<{ data: HistoryPage }>(`/api/v1/projects/${projectId}/history`, {
        params: { ...filter, limit, before: pageParam ?? undefined, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      return data.data;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    staleTime: 10_000,
  });
