import { useState } from 'react'
import ConfirmationModal from '@/components/ConfirmationModal'
import { CheckCircle2, RotateCcw, X } from '@/components/ui/icons'
import type { FinishQuestion } from '@/hooks/useJobWork'
import { plural } from '@/lib/plural'

/** Why the reviewer sent the job back. It is gone until the job is opened again once it was read. */
export function ReturnedNote({ reason }: { reason: string }) {
  const [read, setRead] = useState<string | null>(null)
  if (read === reason) return null
  return (
    <div role="note" className="shrink-0 flex items-start gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950">
      <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
      <p className="min-w-0 flex-1 max-h-24 overflow-y-auto whitespace-pre-line break-words"><strong className="font-semibold">Returned:</strong> {reason}</p>
      <button onClick={() => setRead(reason)} title="Hide this note" aria-label="Hide the reviewer's note" className="-my-0.5 shrink-0 rounded p-1 text-amber-800 transition-colors hover:bg-amber-100 hover:text-amber-950"><X className="h-4 w-4" /></button>
    </div>
  )
}

/** An approved job is finished. Whoever may still change it is told that this changes accepted work. */
export const ApprovedNote = ({ mayCorrect }: { mayCorrect: boolean | undefined }) => (
  <div role="note" className="shrink-0 flex items-start gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-950">
    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
    <p className="min-w-0 flex-1"><strong className="font-semibold">Approved:</strong> {mayCorrect ? 'what you change here changes accepted work.' : mayCorrect === false ? 'this job is finished, so you can look at it but not change it. A maintainer can return it.' : 'this job is finished.'}</p>
  </div>
)

/** Before a job is handed in: at the last image, or when images have no annotations. */
export const FinishDialog = ({ jobId, question: { atEnd, unfinished, total }, onClose, onFinish }: { jobId: string; question: FinishQuestion; onClose: () => void; onFinish: () => Promise<void> }) => (
  <ConfirmationModal
    isOpen onClose={onClose} onConfirm={onFinish} title={atEnd ? 'That was the last image' : `Mark job #${jobId} as done?`} confirmText="Mark as done" cancelText="Keep working"
    message={
      <>
        {atEnd && `Mark job #${jobId} as done and hand it in for review? `}
        {unfinished > 0 ? `${plural(unfinished, 'image')} of ${total.toLocaleString()} ${unfinished === 1 ? 'has' : 'have'} no annotations. That is fine when there is nothing to mark on them.` : 'Every image has annotations.'}
      </>
    }
  />
)
