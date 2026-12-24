import { useEffect, useState, useSyncExternalStore } from 'react'
import { Trash2 } from '@/components/ui/icons'
import type { ImageSaveState } from '@/hooks/useAutoSave'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import type { AnnotationStore } from '@/lib/annotation-store'
import { imagesApi } from '@/lib/api-client'
import type { ImageData } from '@/types/annotations'
import { plural } from '@/lib/plural'

/** Address of the small picture: from the API for a job, from the stored file otherwise. */
function useThumbnail(image: ImageData): string | null {
  const { blob, s3Key, jobId, jobImageId } = image
  const remote = s3Key && jobId && jobImageId ? imagesApi.getImageUrl(s3Key, `${jobId}`, jobImageId) : null
  const { blobUrl } = useAuthenticatedImage(remote)
  const [local, setLocal] = useState<string | null>(null)
  useEffect(() => {
    if (remote || !blob?.size) return
    const url = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only as long as this effect
    setLocal(url)
    return () => URL.revokeObjectURL(url)
  }, [remote, blob])
  return remote ? blobUrl : local
}

function UnsavedBadge({ count, hasError }: ImageSaveState) {
  const text = `${count} unsaved change${count === 1 ? '' : 's'}`
  if (hasError) return <span title={`Sync error - ${text}`} className="absolute top-1 left-1 w-5 h-5 bg-red-600 rounded-full border border-white flex items-center justify-center text-white text-xs font-bold">!</span>
  if (count > 5) return <span title={text} className="absolute top-1 left-1 bg-orange-700 text-white text-xs px-1.5 rounded-full border border-white font-medium">{count}</span>
  return <span title={text} className="absolute top-1.5 left-1.5 w-2.5 h-2.5 bg-orange-500 rounded-full border border-white" />
}

interface ImageThumbnailProps {
  image: ImageData
  position: number
  isCurrent: boolean
  store: AnnotationStore
  unsaved?: ImageSaveState
  onSelect: () => void
  /** Only images of this browser can be removed. */
  onRemove?: () => void
}

export function ImageThumbnail({ image, position, isCurrent, store, unsaved, onSelect, onRemove }: ImageThumbnailProps) {
  const count = useSyncExternalStore(store.subscribe, () => store.get(image.id).length)
  const url = useThumbnail(image)
  return (
    <div className="group relative w-[86px] h-[86px]">
      <button
        type="button"
        data-image={image.id}
        onClick={onSelect}
        title={image.displayName}
        aria-label={`Image ${position}: ${image.displayName}${count > 0 ? `, ${plural(count, 'annotation')}` : ''}`}
        aria-current={isCurrent}
        tabIndex={isCurrent ? 0 : -1}
        className={`block w-full h-full rounded overflow-hidden border-3 transition-[transform,border-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
          isCurrent ? 'border-emerald-400 ring-2 ring-emerald-500/60 shadow-md shadow-emerald-500/30 scale-110' : 'border-gray-600 hover:border-gray-500'
        }`}
      >
        {url ? <img src={url} alt="" draggable={false} className="w-full h-full object-cover bg-gray-900" /> : <span className="block w-full h-full bg-gray-300 animate-pulse" />}
        {count > 0 && <span className="absolute top-1 right-1 bg-emerald-700 text-white text-xs px-1.5 py-0.5 rounded">{count}</span>}
        {unsaved && <UnsavedBadge {...unsaved} />}
      </button>
      {onRemove && (
        <button
          type="button" onClick={onRemove} title="Delete image" aria-label={`Delete ${image.displayName}`} tabIndex={isCurrent ? 0 : -1}
          className="absolute bottom-1 left-1 p-1 bg-red-600 hover:bg-red-700 text-white rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      )}
    </div>
  )
}
