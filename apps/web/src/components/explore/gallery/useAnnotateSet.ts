/** Takes what was filtered or selected to the annotation page as a set, whatever tasks and jobs it is in. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { addedWords, addressOfSet, shortened, USUAL_SETS } from '@/lib/annotate-set';
import { setsApi, type SetInfo, type SetRequest } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { openSetTab } from '@/lib/set-tab';
import { keepSetInfo, keepSetLimit, prefetchFirstOf, setsQuery, wantedSetQuery } from '@/lib/set-queries';

const NO_SETS: SetInfo[] = [];

/** The pointer stays this long on a button before it counts as on its way to a press. */
const RESTS_MS = 60;

/** What to annotate, and what the set is called for it. */
export interface Wanted {
  request: SetRequest;
  origin: { name: string; why: string };
}

/** What happened to the last "Add to set". */
interface Report {
  set: SetInfo;
  text: string;
  /** The first image that was added, or else the first one that was asked for. */
  imageId?: string;
  /** What Undo takes back. Null when nothing is new. */
  additionId: number | null;
}

interface AnnotateSetOptions {
  projectId: string;
  /** What the next set would be made of. */
  wanted: Wanted;
  /** The address of Explore with its filters, to come back to. */
  buildShareUrl: () => string;
}

export function useAnnotateSet({ projectId, wanted, buildShareUrl }: AnnotateSetOptions) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const { data } = useQuery(setsQuery(projectId));
  const sets = data?.sets ?? NO_SETS;
  const working = sets.filter(({ archived_at }) => archived_at === null);
  // The newest one that this person made, unless somebody chose another. Selected images should not land in the work of a colleague by accident
  const [chosenId, setChosenId] = useState<string | null>(null);
  const current = working.find(({ id }) => id === chosenId) ?? working.find(({ is_mine }) => is_mine) ?? working[0] ?? null;
  const [report, setReport] = useState<Report | null>(null);
  const dismissReport = useCallback(() => setReport(null), []);
  const isUndoing = useRef(false);
  const [busy, setBusy] = useState<'annotate' | 'add' | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const prepare = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // A click asks for the same and waits for this answer, so a failure is told then
      void queryClient.fetchQuery(wantedSetQuery(projectId, wanted.request)).then((found) => prefetchFirstOf(queryClient, found), () => {});
    }, RESTS_MS);
  };

  const explore = () => {
    const view = new URL(buildShareUrl()).searchParams.get('view') ?? undefined;
    // `filter` is how older links say what is in `view`
    return { ...router.state.location.search, filter: undefined, mode: undefined, tab: 'explore', view };
  };

  const keep = (setId: string, set: SetInfo | null) => keepSetInfo(queryClient, projectId, setId, set);

  /** Null after saying what went wrong. */
  const asked = async <T>(failed: string, ask: () => Promise<T>): Promise<T | null> => {
    try {
      return await ask();
    } catch (error) {
      toast.error(`${failed} ${describeServiceError(error)}`);
      // Somebody else may have archived or deleted it
      void queryClient.invalidateQueries({ queryKey: setsQuery(projectId).queryKey });
      return null;
    }
  };

  /** In a tab of its own. A browser that does not allow that gets it here. */
  const open = (set: SetInfo, imageId?: string) => {
    const setId = addressOfSet(set);
    if (!openSetTab(setId, imageId)) void navigate({ to: '/annotation', search: { setId, imageId } });
  };

  return {
    projectId,
    /** False until the server told which sets there are. */
    isKnown: data !== undefined,
    /** The set that more images go to. */
    current,
    /** Those that are not in the archive, the newest first. */
    working,
    archived: sets.filter(({ archived_at }) => archived_at !== null),
    /** How many the project can have, with those in the archive. */
    limit: data?.limit ?? USUAL_SETS,
    canChangeLimit: data?.can_change_limit ?? false,
    busy,
    prepare,
    open,
    keep,
    /** What others did, and how far this person is in the tab of a set. */
    refresh: () => void queryClient.invalidateQueries({ queryKey: setsQuery(projectId).queryKey }),
    report,
    dismissReport,
    annotate: async () => {
      setBusy('annotate');
      const { request, origin } = wanted;
      const set = await asked('The set could not be made.', () => setsApi.create(projectId, { request, name: shortened(origin.name), why: shortened(origin.why), explore: explore() }));
      setBusy(null);
      if (!set) return;
      keep(set.id, set);
      setChosenId(set.id);
      setReport(null);
      open(set);
    },
    /** True when the selection has done its work, also when all of it was there already. */
    add: async (setId: string) => {
      setBusy('add');
      const { request, origin } = wanted;
      const added = await asked('Nothing was added.', () => setsApi.add(projectId, setId, { request, why: shortened(origin.why) }));
      setBusy(null);
      if (!added) return false;
      keep(setId, added.set);
      setChosenId(setId);
      setReport({ set: added.set, imageId: added.first_image_id ?? undefined, additionId: added.addition_id, text: addedWords(added) });
      return true;
    },
    undoAdd: async () => {
      // A second press would ask for what is gone by then, and be told that nothing was taken back
      if (report?.additionId == null || isUndoing.current) return;
      isUndoing.current = true;
      const { set: { id }, additionId } = report;
      const set = await asked('Nothing was taken back.', () => setsApi.takeBack(projectId, id, additionId));
      isUndoing.current = false;
      if (!set) return;
      keep(id, set);
      setReport({ set, additionId: null, text: `Taken back, ${set.image_count.toLocaleString()} in the set` });
    },
    archive: async (setId: string, isArchived: boolean) => {
      const set = await asked(isArchived ? 'The set is not archived.' : 'The set is still in the archive.', () => setsApi.archive(projectId, setId, isArchived));
      if (set) keep(setId, set);
    },
    /** All of them or none. */
    remove: async (setIds: string[]) => {
      const isGone = await asked(setIds.length === 1 ? 'The set is not deleted.' : 'None of the sets is deleted.', () => setsApi.deleteSeveral(projectId, setIds).then(() => true));
      if (isGone) setIds.forEach((id) => keep(id, null));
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

export type AnnotateSetActions = ReturnType<typeof useAnnotateSet>;
