import { memo, useState } from 'react'
import { TileHalf } from '@/components/explore/TileHalf'
import { Check, ImageOff, RefreshCw } from '@/components/ui/icons'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { cn } from '@/lib/utils'
import { shareApi } from '../api/share'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem } from '../types'
import { isChosen } from '../utils/selection'

interface FileTileProps {
  item: FileItem
  index: number
  count: number
  /** The one that Tab reaches. */
  isTabStop: boolean
  /** Its share of the width of the row. */
  weight: number
  /** Tells width / height once the thumbnail is there. */
  onShape: (path: string, shape: number) => void
}

/** An image of the gallery. The gallery listens for the clicks and keys. */
export const FileTile = memo(function FileTile({ item, index, count, isTabStop, weight, onShape }: FileTileProps) {
  const isSelected = useFileSelectionStore(({ selection }) => isChosen(selection, item.path))
  const [attempt, setAttempt] = useState(0)
  const { blobUrl, error } = useAuthenticatedImage(shareApi.thumbnailUrl(item, window.devicePixelRatio > 1 ? '3x' : '2x', attempt))

  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-label={item.name}
      aria-setsize={count}
      aria-posinset={index + 1}
      tabIndex={isTabStop ? 0 : -1}
      data-index={index}
      style={{ flex: `${weight} 1 0%` }}
      className={cn(
        'group/tile relative min-w-0 cursor-pointer overflow-hidden rounded-xs bg-gray-200 ring-1 ring-gray-200 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-tint',
        isSelected && 'ring-[3px] ring-brand-500'
      )}
    >
      {blobUrl ? (
        <img
          src={blobUrl}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onShape(item.path, naturalWidth / naturalHeight)}
          className="size-full object-cover"
        />
      ) : (
        error && (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 px-2 text-center text-xs text-gray-700">
            <ImageOff className="size-5 text-gray-500" />
            Could not be loaded
            <button
              type="button"
              tabIndex={-1}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                setAttempt(attempt + 1)
              }}
              className="relative z-10 inline-flex h-6 items-center gap-1 rounded-xs border border-(--control-line) bg-white px-2 font-medium text-gray-800 hover:border-brand-300 hover:bg-brand-50"
            >
              <RefreshCw className="size-3" />
              Try again
            </button>
          </span>
        )
      )}

      <TileHalf half="select" title={`${item.name}\n${isSelected ? 'Deselect' : 'Select'}, or drag over several`} className="peer/select hover:opacity-100" />
      <TileHalf half="open" title={`${item.name}\nOpen`} className="hover:opacity-100" />

      <span aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-center gap-1.5 peer-hover/select:[&>:first-child]:ring-2">
        <span className={cn('grid size-[18px] shrink-0 place-items-center rounded-xs border ring-brand-500', isSelected ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 bg-white/85 dark:border-white/80')}>
          {isSelected && <Check className="size-3" />}
        </span>
        <span className="truncate rounded-xs bg-chip/90 px-2 text-xs font-medium leading-5 text-white">
          {item.name}
        </span>
      </span>
    </div>
  )
})
