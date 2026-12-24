import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { jobsApi, type Job } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { invalidateWork, patchCachedJob } from '@/lib/queries';

/** Changes to the jobs of a task, from the job list and from the job itself. */
export function useJobChange(taskId: string, projectId: string) {
  const queryClient = useQueryClient();

  /** Run a change on a job, show its result in the list, and say what went wrong if it did. */
  const change = async (job: Job, request: () => Promise<Job>, done: string, failed: string): Promise<boolean> => {
    let isDone = true;
    try {
      const saved = await request();
      patchCachedJob(queryClient, taskId, job.id, {
        status: saved.status,
        rejection_reason: saved.rejection_reason,
        assignee_id: saved.assignee_id,
        assignee: saved.assignee ?? null,
      });
      toast.success(done);
    } catch (err) {
      isDone = false;
      toast.error(getApiErrorMessage(err, failed));
    }
    invalidateWork(queryClient, projectId);
    return isDone;
  };

  const accept = (job: Job) =>
    change(job, () => jobsApi.approve(job.id, true), `Job #${job.id} accepted`, 'The job could not be accepted');

  const returnJob = (job: Job, reason: string) =>
    change(
      job,
      async () => {
        await jobsApi.approve(job.id, false, reason);
        // The annotator can only finish a job that is in progress, so it goes straight back to that.
        return jobsApi.reopen(job.id);
      },
      `Job #${job.id} was returned`,
      'The job could not be returned'
    );

  return { change, accept, returnJob };
}
