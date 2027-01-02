/** Hands a job in for review. It asks first for the same reasons as the annotation page: images without annotations, and suggestions nobody decided on. */

import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Modal } from '@/components/ui/Modal';
import { jobsApi, suggestionsApi } from '@/lib/api-client';
import { describeServiceError } from '@/lib/api-error';
import { plural } from '@/lib/format';
import { invalidateWork } from '@/lib/queries';

interface Question {
  unfinished: number;
  total: number;
  suggestions: number;
}

const failed = (error: unknown) => void toast.error(`The job could not be sent. ${describeServiceError(error)}`);

export function SendJobButton({ jobId, projectId, className }: { jobId: number; projectId: number; className?: string }) {
  const queryClient = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);

  const send = async () => {
    setIsBusy(true);
    try {
      await jobsApi.complete(String(jobId));
      toast.success(`Job #${jobId} is done and waits for review`);
    } catch (error) {
      failed(error);
    }
    setQuestion(null);
    setIsBusy(false);
    // Also after a failure: somebody else may have changed it
    invalidateWork(queryClient, String(projectId));
  };

  const ask = async () => {
    setIsBusy(true);
    try {
      // What the panel knows can be from before somebody deleted an annotation
      const [job, { open }] = await Promise.all([jobsApi.get(String(jobId)), suggestionsApi.summary(jobId)]);
      const unfinished = job.total_images - job.annotated_images;
      if (unfinished <= 0 && open === 0) return await send();
      setQuestion({ unfinished, total: job.total_images, suggestions: open });
    } catch (error) {
      failed(error);
    }
    setIsBusy(false);
  };

  const { unfinished = 0, total = 0, suggestions = 0 } = question ?? {};
  return (
    <>
      <Button variant="open" size="sm" className={className} isLoading={isBusy && !question} onClick={() => void ask()} aria-label={`Send job ${jobId} to review`}>
        Send to review
      </Button>
      <Modal
        isOpen={question !== null}
        onClose={() => setQuestion(null)}
        blocking={isBusy}
        maxWidth="md"
        title={suggestions > 0 ? `${plural(suggestions, 'suggestion')} ${suggestions === 1 ? 'is' : 'are'} still open` : `Send job #${jobId} to review?`}
        footer={
          <>
            <Button variant="outline" isLoading={isBusy} onClick={() => void send()}>
              {suggestions > 0 ? 'Send anyway' : 'Send to review'}
            </Button>
            <Link to="/annotation" search={{ jobId: String(jobId) }} data-autofocus className={buttonVariants()}>
              Look at them
            </Link>
          </>
        }
      >
        <div className="space-y-3 text-sm text-gray-700">
          {suggestions > 0 && <p>Nobody has decided on them yet, so they stay out of exports.</p>}
          {unfinished > 0 && (
            <p>
              {plural(unfinished, 'image')} of {total.toLocaleString()} {unfinished === 1 ? 'has' : 'have'} no annotations. That is fine when there is nothing to mark on them.
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
