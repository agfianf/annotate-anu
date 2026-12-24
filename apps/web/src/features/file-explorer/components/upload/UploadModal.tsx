import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { plural } from '@/lib/format'
import { fileTreeKeys } from '../../hooks/useFileTree'
import { uploadImages, type UploadProgress, type UploadResult } from '../../utils/uploadImages'
import { PathAutocomplete } from '../PathAutocomplete'
import { DropZone } from './DropZone'

interface UploadModalProps {
  onClose: () => void
  initialDestination: string
}

/** Uploads as soon as files are chosen, closes when all went well, and lists what did not. */
export function UploadModal({ onClose, initialDestination }: UploadModalProps) {
  const queryClient = useQueryClient()
  const [destination, setDestination] = useState(initialDestination)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [failed, setFailed] = useState<UploadResult['failed']>([])

  const close = () => {
    setFailed([])
    onClose()
  }

  const upload = async (files: File[]) => {
    if (files.length === 0) return
    setFailed([])
    setProgress({ done: 0, total: files.length })
    const result = await uploadImages(destination.replace(/^\/+|\/+$/g, ''), files, setProgress)
    setProgress(null)
    void queryClient.invalidateQueries({ queryKey: fileTreeKeys.all })

    if (result.paths.size > 0) toast.success(`Uploaded ${plural(result.paths.size, 'image')}`)
    if (result.failed.length > 0) setFailed(result.failed)
    else close()
  }

  return (
    <Modal
      isOpen
      onClose={close}
      title="Upload images"
      maxWidth="lg"
      blocking={progress !== null}
      footer={
        !progress && (
          <Button type="button" variant="ghost" onClick={close}>
            Close
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="upload-folder" className="mb-1.5 block text-sm font-medium text-gray-800">
            Folder
          </label>
          <PathAutocomplete
            id="upload-folder"
            value={destination}
            onChange={setDestination}
            placeholder="Top folder"
            disabled={progress !== null}
            className="field"
          />
        </div>
        {progress ? (
          <div role="status">
            <p className="mb-1.5 text-sm text-gray-800">
              Uploading {progress.done.toLocaleString()} of {plural(progress.total, 'image')}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full origin-left rounded-full bg-emerald-500 transition-transform duration-200 ease-out"
                style={{ transform: `scaleX(${progress.done / progress.total})` }}
              />
            </div>
          </div>
        ) : (
          <DropZone onFilesAdded={(files) => void upload(files)} />
        )}
        {failed.length > 0 && (
          <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            <p className="font-medium">{plural(failed.length, 'image')} could not be uploaded. Choose them again to retry.</p>
            <ul className="mt-1 max-h-32 overflow-y-auto">
              {failed.map((file, index) => (
                <li key={index}>
                  {file.name}: {file.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}
