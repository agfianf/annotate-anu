/** Sets of versions 0.9.0 and 0.10.0, which were only in this browser. Nobody else sees them until somebody moves them to the project. */

import { useState } from 'react';
import toast from 'react-hot-toast';
import { setsApi } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { browserSets, forgetBrowserSet } from '@/lib/browser-sets';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';

export function useBrowserSets({ projectId, keep }: AnnotateSetActions, canAnnotate: boolean) {
  const [kept, setKept] = useState(() => ({ projectId, sets: browserSets(projectId) }));
  if (kept.projectId !== projectId) setKept({ projectId, sets: browserSets(projectId) });
  const [isMoving, setIsMoving] = useState(false);
  const readAgain = () => setKept({ projectId, sets: browserSets(projectId) });
  return {
    sets: canAnnotate ? kept.sets : [],
    isMoving,
    /** One after the other. Each is forgotten here once the server has it, so a failure loses none and makes none twice. One that fails, as when its images are deleted, does not hold up the rest. */
    move: async () => {
      setIsMoving(true);
      for (const old of browserSets(projectId)) {
        const { name, why, explore, matches, imageIds, opened, isArchived } = old;
        try {
          const { id } = await setsApi.create(projectId, { request: { job_image_ids: imageIds }, name, why, explore, matches });
          forgetBrowserSet(old);
          if (opened.length > 0) await setsApi.opened(projectId, id, opened);
          keep(id, isArchived ? await setsApi.archive(projectId, id, true) : await setsApi.info(projectId, id));
        } catch (error) {
          toast.error(`“${name}” was not moved completely. ${describeServiceError(error)}`, { id: old.key });
        }
      }
      readAgain();
      setIsMoving(false);
    },
    forget: () => {
      browserSets(projectId).forEach(forgetBrowserSet);
      readAgain();
    },
  };
}
