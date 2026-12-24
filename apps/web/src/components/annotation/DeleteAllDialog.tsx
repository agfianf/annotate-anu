import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { plural } from '@/lib/plural'
import type { Annotation } from '@/types/annotations'

interface DeleteAllDialogProps {
  jobId: string
  annotations: Annotation[]
  onClose: () => void
  onDelete: () => void
}

/** Empties a whole job. The labels and images belong to its project and stay. Unlike other questions it starts at Cancel, so that Enter pressed twice in the menu deletes nothing. */
export const DeleteAllDialog = ({ jobId, annotations, onClose, onDelete }: DeleteAllDialogProps) => (
  <Modal
    isOpen onClose={onClose} title={`Delete all annotations of job #${jobId}?`} maxWidth="md"
    footer={
      <>
        <Button variant="ghost" data-autofocus onClick={onClose}>Cancel</Button>
        <Button variant="destructive" onClick={onDelete}>Delete {plural(annotations.length, 'annotation')}</Button>
      </>
    }
  >
    <p className="leading-relaxed text-gray-700">
      This deletes <strong className="font-semibold text-gray-900">{plural(annotations.length, 'annotation')} on {plural(new Set(annotations.map(a => a.imageId)).size, 'image')}</strong>, also those of other people. The images and labels stay. Until you leave this page, Undo brings them back, on each image by itself.
    </p>
  </Modal>
)
