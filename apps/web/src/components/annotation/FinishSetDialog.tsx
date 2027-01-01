import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import type { FinishedSet, SetQuestion } from '@/hooks/useSetWork'
import { plural } from '@/lib/plural'

const MARKS_KEY = 'finishedSetIsGood'

interface FinishSetDialogProps {
  question: SetQuestion
  onOpenImage: (imageId: string) => void
  onClose: () => void
  /** Null when it could not be finished, which is told elsewhere. */
  onFinish: (marksGood: boolean) => Promise<FinishedSet | null>
  onLeave: () => void
}

/** Nothing happens to a set by itself: somebody says that it is done, and sees before that what follows from it. */
export function FinishSetDialog({ question: { atEnd, opened, total, notOpened, good }, onOpenImage, onClose, onFinish, onLeave }: FinishSetDialogProps) {
  const [marksGood, setMarksGood] = useState(() => localStorage.getItem(MARKS_KEY) !== 'false')
  const [isBusy, setIsBusy] = useState(false)
  const [finished, setFinished] = useState<FinishedSet | null>(null)
  const marks = marksGood && good.length > 0
  const finish = async () => {
    setIsBusy(true)
    localStorage.setItem(MARKS_KEY, String(marksGood))
    setFinished(await onFinish(marks))
    setIsBusy(false)
  }

  if (finished) {
    return (
      <Modal isOpen onClose={onLeave} title="The set is finished" maxWidth="md" footer={<Button data-autofocus onClick={onLeave}>Back to Explore</Button>}>
        <p className="text-sm leading-relaxed text-gray-700">
          Your changes are saved in the jobs.{finished.marked > 0 && ` ${plural(finished.marked, 'image')} ${finished.marked === 1 ? 'is' : 'are'} marked as good.`}{' '}The list is in the archive, beside <em className="font-medium not-italic">Sets</em> in Explore.
        </p>
      </Modal>
    )
  }
  return (
    <Modal
      isOpen onClose={onClose} title={atEnd ? 'That was the last image' : 'Finish this set?'} maxWidth="md" blocking={isBusy}
      footer={
        <>
          {notOpened ? (
            <Button variant="outline" data-autofocus onClick={() => { onOpenImage(notOpened); onClose() }} disabled={isBusy}>Open the next one</Button>
          ) : (
            <Button variant="outline" onClick={onClose} disabled={isBusy}>Keep working</Button>
          )}
          <Button data-autofocus={notOpened ? undefined : true} onClick={() => void finish()} isLoading={isBusy}>Finish set</Button>
        </>
      }
    >
      <div className="space-y-4 text-sm leading-relaxed text-gray-700">
        <p>
          {notOpened ? <strong className="font-medium text-gray-900">You opened {opened.toLocaleString()} of {plural(total, 'image')}.</strong> : `You opened ${total === 1 ? 'its image' : `all ${total.toLocaleString()} images`}.`}
          {' '}Finishing moves this temporary list to the archive. Your changes stay in the jobs, and the jobs keep their status.
        </p>
        {good.length > 0 && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xs border border-rule p-3 text-gray-900 transition-colors hover:bg-band">
            <input type="checkbox" checked={marksGood} disabled={isBusy} onChange={event => setMarksGood(event.target.checked)} className="mt-0.5 size-4 accent-brand-600" />
            <span>
              Mark {notOpened ? `the ${plural(good.length, 'image')} you opened` : plural(good.length, 'image')} as good
              <span className="block text-gray-600">As in a review in Explore. This replaces “Needs a fix”.</span>
            </span>
          </label>
        )}
      </div>
    </Modal>
  )
}
