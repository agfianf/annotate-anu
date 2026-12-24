/** Sends a finished job back to its annotator, with the reason they will read. */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import type { Job } from '@/lib/api-client';

interface ReturnJobDialogProps {
  job: Job | null;
  onClose: () => void;
  onReturn: (job: Job, reason: string) => Promise<boolean>;
}

export function ReturnJobDialog({ job, onClose, onReturn }: ReturnJobDialogProps) {
  const [reason, setReason] = useState('');
  const [isSending, setIsSending] = useState(false);

  const close = () => {
    setReason('');
    onClose();
  };

  const send = async () => {
    if (!job || !reason.trim()) return;
    setIsSending(true);
    const isDone = await onReturn(job, reason.trim());
    setIsSending(false);
    if (isDone) close();
  };

  const annotator = job?.assignee?.full_name || job?.assignee?.username;
  return (
    <Modal
      isOpen={job !== null}
      onClose={close}
      title={`Return job #${job?.id}`}
      description={annotator ? `${annotator} sees your note next to the job.` : 'The note is shown next to the job.'}
      maxWidth="lg"
      blocking={isSending}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={isSending}>
            Cancel
          </Button>
          <Button onClick={() => void send()} disabled={!reason.trim()} isLoading={isSending}>
            Return job
          </Button>
        </>
      }
    >
      <label htmlFor="return-reason" className="mb-1.5 block text-sm font-medium text-gray-800">
        What needs to change?
      </label>
      <textarea
        id="return-reason"
        className="field"
        rows={4}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Images 12 to 20 miss the parked cars on the left."
        autoFocus
      />
    </Modal>
  );
}
