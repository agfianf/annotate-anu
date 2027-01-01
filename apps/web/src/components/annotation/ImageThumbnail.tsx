import { useSyncExternalStore } from 'react'
import { Trash2 } from '@/components/ui/icons'
import type { ImageSaveState } from '@/hooks/useAutoSave'
import { useThumbnail } from '@/hooks/useThumbnail'
import type { AnnotationStore } from '@/lib/annotation-store'
import type { ImageData } from '@/types/annotations'
import { plural } from '@/lib/plural'
import { SuggestionCount } from './SuggestionCount'

function UnsavedBadge({ count, hasError }: ImageSaveState) {
  const text = `${count} unsaved change${count === 1 ? '' : 's'}`
  if (hasError) return <span title={`Sync error - ${text}`} className="absolute top-1 left-1 w-5 h-5 bg-red-600 rounded-xs border border-white flex items-center justify-center text-white text-xs font-bold">!</span>
  if (count > 5) return <span title={text} className="type-figure absolute left-1.5 top-1.5 rounded-xs bg-amber-700 px-1.5 py-0.5 text-white">{count}</span>
  return <span title={text} className="absolute top-2 left-2 w-2.5 h-2.5 bg-amber-500 rounded-full border border-white" />
}

interface ImageThumbnailProps {
  image: ImageData
  position: number
  isCurrent: boolean
  store: AnnotationStore
  /** How many annotations the server has for it, until the page has loaded them. */
  stored?: number
  /** Open suggestions of models. */
  suggested?: number
  unsaved?: ImageSaveState
  onSelect: () => void
  /** Only images of this browser can be removed. */
  onRemove?: () => void
}

export function ImageThumbnail({ image, position, isCurrent, store, stored = 0, suggested = 0, unsaved, onSelect, onRemove }: ImageThumbnailProps) {
  const count = useSyncExternalStore(store.subscribe, () => store.has(image.id) ? store.get(image.id).length : stored)
  const url = useThumbnail(image)
  return (
    <div className="group relative w-[86px] h-[86px]">
      <button
        type="button"
        data-image={image.id}
        onClick={onSelect}
        title={image.displayName}
        aria-label={`Image ${position}: ${image.displayName}${count > 0 ? `, ${plural(count, 'annotation')}` : ''}${suggested > 0 ? `, ${plural(suggested, 'suggestion')}` : ''}`}
        aria-current={isCurrent}
        tabIndex={isCurrent ? 0 : -1}
        className="block h-full w-full overflow-hidden rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {url ? <img src={url} alt="" draggable={false} className="w-full h-full object-cover bg-gray-900" /> : <span className="block w-full h-full bg-gray-300 animate-pulse" />}
        {/* On top of the picture, which would cover a border of the button in part */}
        <span aria-hidden="true" className={`absolute inset-0 rounded-xs transition-shadow ${isCurrent ? 'shadow-[inset_0_0_0_3px_var(--color-brand-500)]' : 'group-hover:shadow-[inset_0_0_0_2px_var(--color-gray-400)]'}`} />
        {count > 0 && <span className="absolute top-1.5 right-1.5 type-figure rounded-xs bg-chip px-1.5 py-0.5 text-white">{count}</span>}
        {suggested > 0 && <SuggestionCount count={suggested} />}
        {unsaved && <UnsavedBadge {...unsaved} />}
      </button>
      {onRemove && (
        <button
          type="button" onClick={onRemove} title="Delete image" aria-label={`Delete ${image.displayName}`} tabIndex={isCurrent ? 0 : -1}
          className="absolute bottom-1 left-1 p-1 bg-red-600 hover:bg-red-700 text-white rounded-xs opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      )}
    </div>
  )
}
