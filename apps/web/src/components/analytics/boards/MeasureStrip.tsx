/** How many objects are measured, and the button that measures the others. Out of sight once there are none. */

import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Remark } from '@/components/versions/Remark';
import { analyticsApi } from '@/lib/analytics-client';
import { isMeasuring, measuringQuery, refreshBoards } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { projectQuery } from '@/lib/queries';
import type { ObjectBoardData } from '@/types/explore-boards';

export function MeasureStrip({ projectId, check, isActive }: { projectId: string; check: ObjectBoardData['check']; isActive: boolean }) {
  const queryClient = useQueryClient();
  const { data: project } = useQuery(projectQuery(projectId));
  const mayMeasure = !!project && project.user_role !== 'viewer';
  const progress = measuringQuery(projectId);
  const { data: measuring } = useQuery({ ...progress, enabled: isActive });
  const isRunning = isMeasuring(measuring);

  const start = useMutation({
    mutationFn: () => analyticsApi.startMeasuringObjects(projectId),
    onMutate: () => stop.reset(),
    onSuccess: (started) => {
      queryClient.setQueryData(progress.queryKey, started);
      // Somebody else was faster, and nothing is left to do
      if (!isMeasuring(started)) refreshBoards(queryClient, projectId);
    },
  });
  const stop = useMutation({
    mutationFn: () => analyticsApi.stopMeasuringObjects(projectId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: progress.queryKey }),
  });

  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !isRunning) refreshBoards(queryClient, projectId);
    wasRunning.current = isRunning;
  }, [isRunning, projectId, queryClient]);

  const { objects, measured, failed, waiting } = check;
  if (!isRunning && waiting === 0 && failed === 0) return null;
  const startProblem = start.error?.message || (measuring?.status === 'failed' ? 'The measuring stopped with an error. What was measured is kept.' : null);
  const problem = isRunning ? stop.error?.message : waiting > 0 ? startProblem : null;
  const state = !isRunning
    ? `${measured.toLocaleString()} of ${plural(objects, 'object')} measured`
    : measuring?.status === 'waiting'
      ? 'Waiting for the background worker'
      : `Measured ${measuring!.done.toLocaleString()} of ${plural(measuring!.total, 'object')}`;

  return (
    <section aria-label="Measuring the objects" className="border-b border-rule px-4 py-3 @min-[560px]:px-5">
      <div className="flex min-h-9 flex-wrap items-center gap-x-5 gap-y-2">
        <p className="type-figure text-gray-900">{state}</p>
        {isRunning ? (
          <div role="progressbar" aria-label="Objects measured" aria-valuenow={measuring!.done} aria-valuemin={0} aria-valuemax={measuring!.total} className="min-w-40 flex-1">
            <ProgressBar done={measuring!.done} total={measuring!.total} />
          </div>
        ) : (
          measured < objects && <ProgressBar done={measured} total={objects} className="min-w-40 flex-1" />
        )}
        {mayMeasure &&
          (isRunning ? (
            <Button variant="outline" size="sm" onClick={() => stop.mutate()} isLoading={stop.isPending} className="ml-auto">
              Stop
            </Button>
          ) : (
            waiting > 0 && (
              <Button size="sm" onClick={() => start.mutate()} isLoading={start.isPending} className="ml-auto">
                Measure {plural(waiting, 'object')}
              </Button>
            )
          ))}
      </div>
      {measured === 0 && !isRunning && waiting > 0 && <p className="mt-1 text-xs text-gray-600">The charts of color, light and sharpness need the pixels inside each object.</p>}
      {failed > 0 && !isRunning && (
        <Remark tone="bad" className="mt-2">
          {plural(failed, 'object')} could not be measured, because the image could not be read.
        </Remark>
      )}
      {problem && (
        <Remark tone="bad" role="alert" className="mt-2">
          {problem}
        </Remark>
      )}
    </section>
  );
}
