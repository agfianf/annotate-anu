/** Takes all images of one kind of what needs a look to Explore, or to the annotation page as a temporary set. */

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { addressOfSet, MOST_IMAGES_IN_SET } from '@/lib/annotate-set';
import { setsApi } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { readLookImages, type LookKind } from '@/lib/overview-client';
import { LOOK_KINDS, MOST_IN_ADDRESS } from '@/lib/overview-figures';
import { keepSetInfo } from '@/lib/set-queries';
import { openSetTab } from '@/lib/set-tab';
import { explorePlace } from './explore-places';
import { useSeesAll } from './useSeesAll';

/** Somebody fixed them while the panel was open. Explore would take an empty list for no filter and show every image of the project. */
export function sayNothingIsLeft(client: QueryClient, projectId: number): void {
  toast('Nothing is left to fix here. Somebody was faster.');
  for (const part of ['look', 'versions']) void client.invalidateQueries({ queryKey: ['project', String(projectId), 'overview', part] });
}

/** `lookedAt` tells the images of one look from those of the next. */
export function useLookActions(projectId: number, kind: LookKind, lookedAt: string | null) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<'explore' | 'set' | null>(null);
  const isAllowed = useSeesAll(projectId);

  const images = { queryKey: ['project', String(projectId), 'overview', 'look', kind, lookedAt], queryFn: () => readLookImages(projectId, kind), staleTime: 30_000 };
  const exploreWith = (ids: string[]) => explorePlace(projectId, { image_uids: [...new Set(ids)].slice(0, MOST_IN_ADDRESS) });

  const run = async (what: 'explore' | 'set', failed: string, act: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await act();
    } catch (problem) {
      toast.error(`${failed} ${describeServiceError(problem)}`);
    }
    setBusy(null);
  };

  return {
    busy,
    isAllowed,
    /** When the pointer comes to a button. A click waits for this answer. */
    prepare: () => void client.prefetchQuery(images),
    showInExplore: () =>
      run('explore', 'The images could not be found.', async () => {
        const { shared_image_ids } = await client.fetchQuery(images);
        if (shared_image_ids.length === 0) return sayNothingIsLeft(client, projectId);
        await navigate(exploreWith(shared_image_ids));
      }),
    fixAsSet: () =>
      run('set', 'The set could not be made.', async () => {
        const { job_image_ids, shared_image_ids, matches } = await client.fetchQuery(images);
        if (job_image_ids.length === 0) return sayNothingIsLeft(client, projectId);
        const ids = job_image_ids.slice(0, MOST_IMAGES_IN_SET);
        const { title, isOfImages } = LOOK_KINDS[kind];
        const set = await setsApi.create(String(projectId), {
          request: { job_image_ids: ids },
          name: title,
          why: isOfImages ? '' : title,
          explore: exploreWith(shared_image_ids).search,
          // The server takes them only for images of the set
          matches: Object.fromEntries(ids.flatMap((id) => (matches[id]?.length ? [[id, matches[id]]] : []))),
        });
        keepSetInfo(client, String(projectId), set.id, set);
        const setId = addressOfSet(set);
        // In a tab of its own. A browser that does not allow that gets it here
        if (!openSetTab(setId)) await navigate({ to: '/annotation', search: { setId } });
      }),
  };
}
