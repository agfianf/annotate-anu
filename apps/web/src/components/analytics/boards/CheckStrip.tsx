/** How far the quality check is, and the button that starts it. Out of sight once every image is measured. */

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Remark } from '@/components/versions/Remark';
import { useQualityProgress } from '@/hooks/useQualityProgress';
import { refreshBoards } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { projectQuery } from '@/lib/queries';
import type { CheckState } from '@/types/explore-boards';

export function CheckStrip({ projectId, check, isActive }: { projectId: string; check: CheckState; isActive: boolean }) {
  const queryClient = useQueryClient();
  const { data: project } = useQuery(projectQuery(projectId));
  const mayCheck = !!project && project.user_role !== 'viewer';
  const job = useQualityProgress({ projectId, enabled: isActive });
  const { isProcessing } = job;

  const wasProcessing = useRef(false);
  useEffect(() => {
    if (wasProcessing.current && !isProcessing) refreshBoards(queryClient, projectId);
    wasProcessing.current = isProcessing;
  }, [isProcessing, projectId, queryClient]);

  const { images, measured, failed, waiting } = check;
  // Those of an earlier version have numbers, but not all of them
  const older = Math.max(0, waiting - (images - measured - failed));
  const startProblem = job.startError?.message || (job.isFailed ? 'The check stopped with an error.' : null);
  const problem = isProcessing ? job.cancelError?.message : waiting > 0 ? startProblem : null;
  if (!isProcessing && waiting === 0 && failed === 0) return null;
  const standstill = !job.isStalled
    ? null
    : job.status === 'pending'
      ? 'The check has waited for more than a minute and did not begin. The background worker is busy or not running.'
      : `The check has not moved for more than a minute. ${mayCheck ? 'Stop it and start it again: the images it has checked are kept.' : 'The images it has checked are kept.'}`;

  const state = isProcessing
    ? `Checked ${(job.processed + job.failed).toLocaleString()} of ${plural(job.total, 'image')}`
    : waiting > 0 && older === waiting
      ? `${plural(older, 'image')} to check again, for the sharpness of sharp images and the colors of all pixels`
      : `${measured.toLocaleString()} of ${plural(images, 'image')} checked`;

  return (
    <section aria-label="Quality check" className="border-b border-rule px-4 py-3 @min-[560px]:px-5">
      <div className="flex min-h-9 flex-wrap items-center gap-x-5 gap-y-2">
        <p className="type-figure min-w-0 flex-[0_1_auto] text-gray-900 @min-[560px]:max-w-[60%]">{state}</p>
        {isProcessing ? (
          <div role="progressbar" aria-label="Images checked" aria-valuenow={Math.round(job.progressPct)} aria-valuemin={0} aria-valuemax={100} className="min-w-40 flex-1">
            <ProgressBar done={job.progressPct} total={100} />
          </div>
        ) : (
          measured < images && <ProgressBar done={measured} total={images} className="min-w-40 flex-1" />
        )}
        {mayCheck &&
          (isProcessing ? (
            <Button variant="outline" size="sm" onClick={() => job.cancelJob()} isLoading={job.isCancelling} className="ml-auto">
              Stop
            </Button>
          ) : (
            waiting > 0 && (
              <Button size="sm" onClick={() => job.startJob(50)} isLoading={job.isStarting} className="ml-auto">
                Check {plural(waiting, 'image')}
              </Button>
            )
          ))}
      </div>
      {failed > 0 && !isProcessing && (
        <Remark tone="bad" className="mt-2">
          {plural(failed, 'image')} could not be checked.
        </Remark>
      )}
      {standstill && (
        <Remark tone="warning" role="status" className="mt-2">
          {standstill}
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
