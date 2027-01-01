/** Takes what was filtered or selected to the annotation page as a set, whatever tasks and jobs it is in. */

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import toast from 'react-hot-toast';
import { keepSet, newSet, setOfProject, subscribeToSets, withMore, type SetOrigin } from '@/lib/annotate-set';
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
  const current = useSyncExternalStore(subscribeToSets, () => setOfProject(projectId));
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
  const open = (setId: string) => {
    if (!openSetTab(setId)) void navigate({ to: '/annotation', search: { setId } });
  };

  return {
    /** The set that was made last, as long as it is kept. */
    current,
    busy,
    prepare,
    open,
    annotate: async () => {
      const from = origin();
      const found = await find('annotate');
      if (!found) return;
      const set = newSet(from, found);
      try {
        keepSet(set);
      } catch {
        return void toast.error('This browser has no room left to keep the set. Choose fewer images, or clear the data of this site.');
      }
      queryClient.setQueryData(setQuery(set.id).queryKey, found);
      prefetchFirstOf(queryClient, found);
      open(set.id);
    },
    add: async () => {
      const from = origin();
      const found = await find('add');
      // Another tab may have made a new one meanwhile
      const before = setOfProject(projectId);
      if (!found || !before) return false;
      const set = withMore(before, from, found);
      try {
        keepSet(set);
      } catch {
        toast.error('This browser has no room left to keep more images in the set.');
        return false;
      }
      queryClient.removeQueries({ queryKey: setQuery(set.id).queryKey });
      const added = set.entries.length - before.entries.length;
      if (added > 0) toast.success(`${plural(added, 'image')} added. The set has ${set.entries.length.toLocaleString()} now.`);
      else if (found.images.some(({ id }) => !before.entries.some(({ jobImageId }) => jobImageId === id))) toast.error('The set is full, so nothing was added.');
      else toast('These images are in the set already.');
      return true;
    },
  };
}

export type AnnotateSetActions = ReturnType<typeof useAnnotateSet>;
