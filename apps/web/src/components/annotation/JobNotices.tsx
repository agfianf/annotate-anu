import { useState } from 'react'
import ConfirmationModal from '@/components/ConfirmationModal'
import { CheckCircle2, RotateCcw, X } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import type { FinishQuestion } from '@/hooks/useJobWork'
import { useThumbnail } from '@/hooks/useThumbnail'
import { plural } from '@/lib/plural'
import type { ImageData } from '@/types/annotations'
import { dialogButton } from './dialog-styles'
import { SuggestionCount } from './SuggestionCount'

/** Why the reviewer sent the job back. It is gone until the job is opened again once it was read. */
export function ReturnedNote({ reason }: { reason: string }) {
  const [read, setRead] = useState<string | null>(null)
  if (read === reason) return null
  return (
    <div role="note" className="shrink-0 flex items-start gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950">
      <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
      <p className="min-w-0 flex-1 max-h-24 overflow-y-auto whitespace-pre-line break-words"><strong className="font-semibold">Returned:</strong> {reason}</p>
      <button onClick={() => setRead(reason)} title="Hide this note" aria-label="Hide the reviewer's note" className="-my-0.5 shrink-0 rounded-xs p-1 text-amber-800 transition-colors hover:bg-amber-100 hover:text-amber-950"><X className="h-4 w-4" /></button>
    </div>
  )
}

/** An approved job is finished. Whoever may still change it is told that this changes accepted work. */
export const ApprovedNote = ({ mayCorrect }: { mayCorrect: boolean | undefined }) => (
  <div role="note" className="shrink-0 flex items-start gap-3 border-b border-success-200 bg-success-50 px-4 py-2 text-sm text-success-950">
    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-700" />
    <p className="min-w-0 flex-1"><strong className="font-semibold">Approved:</strong> {mayCorrect ? 'what you change here changes accepted work.' : mayCorrect === false ? 'this job is finished, so you can look at it but not change it. A maintainer can return it.' : 'this job is finished.'}</p>
  </div>
)

/** Pictures shown of the images that somebody should look at. */
const SHOWN_IMAGES = 4

function ImageToLookAt({ image, position, count, onOpen }: { image: ImageData; position: number; count: number; onOpen: () => void }) {
  const url = useThumbnail(image)
  return (
    <button type="button" onClick={onOpen} title={image.displayName} aria-label={`Open image ${position}, ${plural(count, 'suggestion')}`} className="group min-w-0 text-left text-xs text-gray-600">
      <span className="relative block aspect-[3/2] overflow-hidden rounded-xs bg-gray-200 ring-gray-400 group-hover:ring-2">
        {url && <img src={url} alt="" className="h-full w-full object-cover" />}
        <SuggestionCount count={count} />
      </span>
      <span className="mt-1 block">Image {position}</span>
    </button>
  )
}

interface FinishDialogProps {
  jobId: string
  question: FinishQuestion
  images: ImageData[]
  onOpenImage: (imageId: string) => void
  onClose: () => void
  onFinish: () => Promise<void>
}

/** Before a job is handed in: at the last image, when images have no annotations, or when suggestions are open. */
export function FinishDialog({ jobId, question: { atEnd, unfinished, total, suggestions }, images, onOpenImage, onClose, onFinish }: FinishDialogProps) {
  const [isBusy, setIsBusy] = useState(false)
  const withoutAnnotations = unfinished > 0 && `${plural(unfinished, 'image')} of ${total.toLocaleString()} ${unfinished === 1 ? 'has' : 'have'} no annotations. That is fine when there is nothing to mark on them.`
  if (!suggestions) {
    return (
      <ConfirmationModal
        isOpen onClose={onClose} onConfirm={onFinish} title={atEnd ? 'That was the last image' : `Mark job #${jobId} as done?`} confirmText="Mark as done" cancelText="Keep working"
        message={<>{atEnd && `Mark job #${jobId} as done and hand it in for review? `}{withoutAnnotations || 'Every image has annotations.'}</>}
      />
    )
  }
  const toLookAt = images.flatMap((image, i) => {
    const count = suggestions.images[image.jobImageId ?? '']
    return count ? [{ image, count, position: i + 1 }] : []
  })
  const open = (id: string) => { onOpenImage(id); onClose() }
  const finish = async () => {
    setIsBusy(true)
    await onFinish()
    onClose()
  }
  return (
    <Modal
      isOpen onClose={onClose} blocking={isBusy} maxWidth="lg" title={`${plural(suggestions.open, 'suggestion')} ${suggestions.open === 1 ? 'is' : 'are'} still open`}
      footer={
        <>
          <button onClick={() => void finish()} disabled={isBusy} className={dialogButton.cancel}>Mark as done anyway</button>
          <button data-autofocus onClick={() => { if (toLookAt.length > 0) open(toLookAt[0].image.id); else onClose() }} disabled={isBusy} className={dialogButton.confirm}>Look at them</button>
        </>
      }
    >
      <div className="space-y-4 text-sm leading-relaxed text-gray-700">
        <p>Nobody has decided on them yet, so they stay out of exports. They are in {plural(toLookAt.length, 'image')}.</p>
        <div className="grid grid-cols-4 gap-2.5">
          {toLookAt.slice(0, SHOWN_IMAGES).map(({ image, ...rest }) => <ImageToLookAt key={image.id} image={image} {...rest} onOpen={() => open(image.id)} />)}
        </div>
        {withoutAnnotations && <p>{withoutAnnotations}</p>}
      </div>
    </Modal>
  )
}
