/** Takes what was filtered or selected to the annotation page as a set, whatever tasks and jobs it is in. */

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import toast from 'react-hot-toast';
import { addedTo, keepSet, MOST_IMAGES_IN_SET, MOST_SETS, newSet, setById, setsOfProject, subscribeToSets, withMore, type AnnotateSet, type SetOrigin } from '@/lib/annotate-set';
import type { ResolvedSet, SetRequest } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { plural } from '@/lib/format';
import { openSetTab } from '@/lib/set-tab';
import { prefetchFirstOf, setQuery, wantedSetQuery } from '@/lib/set-queries';

/** The pointer stays this long on a button before it counts as on its way to a press. */
const RESTS_MS = 60;

/** What to annotate, and what the set is called for it. */
export interface Wanted {
  request: SetRequest;
  origin: Pick<SetOrigin, 'name' | 'why'>;
}

/** What happened to the last "Add to set". */
interface Report {
  setId: string;
  text: string;
  /** The first image that was added, or else the first one that was asked for. */
  imageId?: string;
  canUndo: boolean;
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
  const sets = useSyncExternalStore(subscribeToSets, () => setsOfProject(projectId));
  const working = sets.filter(({ archivedAt }) => archivedAt === undefined);
  // The newest one, unless somebody chose another
  const [chosenId, setChosenId] = useState<string | null>(null);
  const current = working.find(({ id }) => id === chosenId) ?? working[0] ?? null;
  const [report, setReport] = useState<Report | null>(null);
  const dismissReport = useCallback(() => setReport(null), []);
  const change = useRef<{ before: AnnotateSet; after: AnnotateSet } | null>(null);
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

  const origin = (): SetOrigin => {
    const view = new URL(buildShareUrl()).searchParams.get('view') ?? undefined;
    // `filter` is how older links say what is in `view`
    return { projectId, ...wanted.origin, explore: { ...router.state.location.search, filter: undefined, mode: undefined, tab: 'explore', view } };
  };

  /** The images, or null after saying why there are none. */
  const find = async (as: 'annotate' | 'add'): Promise<ResolvedSet | null> => {
    setBusy(as);
    try {
      const found = await queryClient.fetchQuery(wantedSetQuery(projectId, wanted.request));
      if (found.images.length > 0) return found;
      toast.error(found.skipped.without_job > 0 ? 'None of these images is in a job yet. Put them in a task first, then they can be annotated.' : 'Nothing of this is in the project any more. Refresh the page.');
    } catch (error) {
      toast.error(`The images could not be put together. ${describeServiceError(error)}`);
    } finally {
      setBusy(null);
    }
    return null;
  };

  /** In a tab of its own. A browser that does not allow that gets it here. */
  const open = (setId: string, imageId?: string) => {
    if (!openSetTab(setId, imageId)) void navigate({ to: '/annotation', search: { setId, imageId } });
  };
  const say = (next: Report, done: typeof change.current = null) => {
    change.current = done;
    setReport(next);
  };

  return {
    /** The set that more images go to. */
    current,
    /** Those that are not in the archive, the newest first. */
    working,
    archived: sets.filter(({ archivedAt }) => archivedAt !== undefined),
    busy,
    prepare,
    open,
    report,
    dismissReport,
    annotate: async () => {
      if (sets.length >= MOST_SETS) return void toast.error(`There are ${MOST_SETS} temporary sets in this project, and more do not fit. Delete one in the list of sets above the gallery, or add to one of them.`);
      const from = origin();
      const found = await find('annotate');
      if (!found) return;
      const set = newSet(from, found);
      try {
        keepSet(set);
      } catch {
        return void toast.error('This browser has no room left to keep the set. Delete an older one in the list of sets above the gallery, or choose fewer images.');
      }
      setChosenId(null);
      setReport(null);
      queryClient.setQueryData(setQuery(set.id).queryKey, found);
      prefetchFirstOf(queryClient, found);
      open(set.id);
    },
    /** True when the selection has done its work, also when all of it was there already. */
    add: async (setId: string) => {
      const from = origin();
      const found = await find('add');
      if (!found) return false;
      // Another tab may have changed it meanwhile
      const before = setById(setId);
      if (!before || before.archivedAt !== undefined) {
        toast.error('This set is not there any more. Choose another one, or make a new one with Annotate.');
        return false;
      }
      const after = withMore(before, from, found);
      const { images, objects, first } = addedTo(before, after);
      setChosenId(setId);
      const there = new Set(before.entries.map(({ jobImageId }) => jobImageId));
      const known = found.images.filter(({ id }) => there.has(id)).length;
      const imageId = first ?? found.images.find(({ id }) => there.has(id))?.id;
      const notInJob = found.skipped.without_job > 0 ? `. ${plural(found.skipped.without_job, 'image')} left out: in no job yet` : '';
      const size = after.entries.length.toLocaleString();
      const noRoom = after.leftOut.overLimit - before.leftOut.overLimit;
      const notFitting = noRoom > 0 ? `. ${plural(noRoom, 'image')} left out: a set holds ${MOST_IMAGES_IN_SET.toLocaleString()}` : '';
      if (images + objects === 0) {
        say({ setId, imageId, canUndo: false, text: (known < found.images.length ? `The set is full with ${size} images, so nothing was added` : `Already in the set: ${plural(known, 'image')}`) + notInJob });
        return true;
      }
      try {
        keepSet(after);
      } catch {
        toast.error('This browser has no room left to keep more images in the set. Delete an older set in the list above the gallery.');
        return false;
      }
      queryClient.removeQueries({ queryKey: setQuery(setId).queryKey });
      const marked = objects > 0 ? `${plural(objects, 'object')} marked` : '';
      const text = images > 0 ? `${plural(images, 'image')} added, ${size} in the set` : `Already in the set: ${plural(known, 'image')}. ${marked}`;
      say({ setId, imageId, canUndo: true, text: text + notFitting + notInJob }, { before, after });
      return true;
    },
    undoAdd: () => {
      const done = change.current;
      if (!done) return;
      const { before, after } = done;
      const now = setById(before.id);
      if (now?.changedAt !== after.changedAt) return say({ setId: before.id, canUndo: false, text: 'The set was changed again since then, so nothing was taken back' });
      // It may have gone to the archive meanwhile, and stays there
      keepSet({ ...before, archivedAt: now?.archivedAt, restoredAt: now?.restoredAt });
      queryClient.removeQueries({ queryKey: setQuery(before.id).queryKey });
      say({ setId: before.id, canUndo: false, text: `Taken back, ${before.entries.length.toLocaleString()} in the set` });
    },
  };
}

export type AnnotateSetActions = ReturnType<typeof useAnnotateSet>;
