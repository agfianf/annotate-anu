/** The temporary sets of a project and what can be done with them, for every page that lists them. Making one and adding to it is in `useAnnotateSet`. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import toast from 'react-hot-toast';
import { addressOfSet, USUAL_SETS } from '@/lib/annotate-set';
import { setsApi, type SetInfo } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { stayedWords } from '@/lib/choose-sets';
import { openSetTab } from '@/lib/set-tab';
import { keepSetInfo, keepSetInfos, keepSetLimit, setsQuery } from '@/lib/set-queries';

const NO_SETS: SetInfo[] = [];

export function useSets(projectId: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data } = useQuery(setsQuery(projectId));
  const sets = data?.sets ?? NO_SETS;

  const keep = (setId: string, set: SetInfo | null) => keepSetInfo(queryClient, projectId, setId, set);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: setsQuery(projectId).queryKey });

  /** Null after saying what went wrong. */
  const asked = async <T>(failed: string, ask: () => Promise<T>): Promise<T | null> => {
    try {
      return await ask();
    } catch (error) {
      toast.error(`${failed} ${describeServiceError(error)}`);
      // Somebody else may have archived or deleted it
      refresh();
      return null;
    }
  };

  return {
    projectId,
    /** False until the server told which sets there are. */
    isKnown: data !== undefined,
    /** Those that are not in the archive, the newest first. */
    working: sets.filter(({ archived_at }) => archived_at === null),
    archived: sets.filter(({ archived_at }) => archived_at !== null),
    /** How many the project can have, with those in the archive. */
    limit: data?.limit ?? USUAL_SETS,
    canChangeLimit: data?.can_change_limit ?? false,
    asked,
    keep,
    /** What others did, and how far this person is in the tab of a set. */
    refresh,
    /** In a tab of its own. A browser that does not allow that gets it here. */
    open: (set: SetInfo, imageId?: string) => {
      const setId = addressOfSet(set);
      if (!openSetTab(setId, imageId)) void navigate({ to: '/annotation', search: { setId, imageId } });
    },
    /** One after the other, because the server takes one at a time. One that fails does not hold up the rest. Gives back those that stayed where they were, after saying so. */
    archive: async (setIds: readonly string[], isArchived: boolean): Promise<string[]> => {
      const moved = new Map<string, SetInfo>();
      let reason: unknown;
      for (const id of setIds) {
        try {
          moved.set(id, await setsApi.archive(projectId, id, isArchived));
        } catch (error) {
          reason ??= error;
          // Nobody answers, so the rest would only wait for the same
          if (!(error as { response?: unknown }).response) break;
        }
      }
      const stayed = setIds.filter((id) => !moved.has(id));
      if (moved.size > 0) keepSetInfos(queryClient, projectId, moved);
      if (stayed.length > 0) toast.error(`${stayedWords(stayed.length, setIds.length, isArchived)} ${describeServiceError(reason)}`);
      if (stayed.length > 0 || setIds.length > 1) refresh();
      return stayed;
    },
    /** All of them or none. */
    remove: async (setIds: readonly string[]) => {
      const isGone = await asked(setIds.length === 1 ? 'The set is not deleted.' : 'None of the sets is deleted.', () => setsApi.deleteSeveral(projectId, [...setIds]).then(() => true));
      if (isGone) keepSetInfos(queryClient, projectId, new Map(setIds.map((id) => [id, null])));
    },
    /** False after saying what went wrong. */
    setLimit: async (wantedLimit: number) => {
      const limit = await asked('The limit stays as it was.', () => setsApi.setLimit(projectId, wantedLimit));
      if (limit === null) return false;
      keepSetLimit(queryClient, projectId, limit);
      return true;
    },
  };
}

export type Sets = ReturnType<typeof useSets>;
