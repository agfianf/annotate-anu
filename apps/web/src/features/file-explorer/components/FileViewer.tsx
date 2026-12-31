import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Check, ChevronLeft, ChevronRight, ImageOff, RefreshCw, Trash2, X } from '@/components/ui/icons'
import { PanelStrip } from '@/components/ui/Panel'
import { getCachedImageUrl, useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { useDialog } from '@/hooks/useDialog'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { shareApi } from '../api/share'
import { useImageInfo } from '../hooks/useFileTree'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem } from '../types'
import { formatFileSize, formatImageType } from '../utils/format'
import { getParentPath } from '../utils/pathUtils'
import { isChosen } from '../utils/selection'

/** The image as large as it fits. Its thumbnail stands in until it is there, and instead of it when the server does not have it. */
function Stage({ item }: { item: FileItem }) {
  const [attempt, setAttempt] = useState(0)
  const [isUnreadable, setIsUnreadable] = useState(false)
  const original = useAuthenticatedImage(shareApi.originalUrl(item, attempt))
  const thumbnail = useAuthenticatedImage(shareApi.thumbnailUrl(item, '4x', attempt))
  // Immediately reuse whichever thumbnail tier the grid tile already decoded so opening a file has zero spinner flash.
  const gridCached =
    getCachedImageUrl(shareApi.thumbnailUrl(item, window.devicePixelRatio > 1 ? '3x' : '2x', attempt)) ??
    getCachedImageUrl(shareApi.thumbnailUrl(item, '2x', attempt))
  const isMissing = original.error !== null || isUnreadable
  const url = isMissing ? (thumbnail.blobUrl ?? gridCached) : (original.blobUrl ?? thumbnail.blobUrl ?? gridCached)

  if (isMissing && thumbnail.error) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 px-6 text-center text-sm text-white">
        <ImageOff className="size-7" />
        This image could not be loaded
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setIsUnreadable(false)
            setAttempt(attempt + 1)
          }}
        >
          <RefreshCw />
          Try again
        </Button>
      </div>
    )
  }
  if (!url) return <span role="status" aria-label="Loading the image" className="size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />
  return (
    <>
      <img src={url} alt={item.name} draggable={false} onError={() => setIsUnreadable(true)} className="absolute inset-0 size-full object-contain" />
      {isMissing && <p className="absolute inset-x-0 bottom-3 mx-auto w-fit rounded-xs bg-chip/90 px-2.5 py-1 text-xs text-white">Smaller copy. The full size could not be loaded.</p>}
    </>
  )
}

const Detail = ({ name, isFigure, children }: { name: string; isFigure?: boolean; children: ReactNode }) => (
  <div className="flex items-baseline gap-4 py-1.5">
    <dt className="w-24 shrink-0 text-gray-600">{name}</dt>
    <dd className={cn('min-w-0 flex-1 text-gray-900 [overflow-wrap:anywhere]', isFigure && 'type-figure')}>{children}</dd>
  </div>
)

function Details({ item }: { item: FileItem }) {
  const { data: info, isPending } = useImageInfo(item)
  const type = item.mimeType ?? info?.mimeType
  return (
    <dl className="px-4 py-3 text-sm sm:px-6">
      <Detail name="Folder">{getParentPath(item.path)?.replaceAll('/', ' / ') || 'All files'}</Detail>
      {(isPending || info) && (
        <Detail name="Dimensions" isFigure>
          {info ? `${info.width} × ${info.height} px` : <span className="skeleton block h-4 w-28" />}
        </Detail>
      )}
      {item.size !== undefined && (
        <Detail name="Size" isFigure>
          {formatFileSize(item.size)}
        </Detail>
      )}
      {type && <Detail name="Type">{formatImageType(type)}</Detail>}
      {item.modifiedAt && (
        <Detail name="Changed" isFigure>
          {formatDate(item.modifiedAt)}
        </Detail>
      )}
    </dl>
  )
}

/** Loads the next thumbnail before it is asked for. */
function Ahead({ item }: { item: FileItem }) {
  useAuthenticatedImage(shareApi.thumbnailUrl(item, '4x'))
  return null
}

interface FileViewerProps {
  items: readonly FileItem[]
  index: number
  onMove: (index: number) => void
  onClose: (index: number) => void
  onToggle: (item: FileItem) => void
  onDelete: (paths: string[]) => void
}

/** One image over the whole window with its details. The arrow keys go to the images next to it. */
export function FileViewer({ items, index, onMove, onClose, onToggle, onDelete }: FileViewerProps) {
  const element = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const item = items[index]
  const isSelected = useFileSelectionStore(({ selection }) => isChosen(selection, item.path))
  useDialog(element, true, () => onClose(index))

  const isFirst = index === 0
  const isLast = index === items.length - 1
  // Not disabled at the ends: a disabled button would lose the focus, and the arrow keys with it.
  const previous = () => !isFirst && onMove(index - 1)
  const next = () => !isLast && onMove(index + 1)

  return createPortal(
    <div
      ref={element}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') previous()
        else if (event.key === 'ArrowRight') next()
        else return
        event.preventDefault()
      }}
      className="fixed inset-0 z-50 flex flex-col bg-white outline-none"
    >
      <header className="flex min-h-[69px] shrink-0 items-center gap-1 border-b border-rule py-2 pl-4 pr-2 sm:pl-6 lg:pr-4">
        <div id={titleId} aria-live="polite" className="mr-auto min-w-0 pr-2">
          <p className="type-figure text-gray-600">
            {(index + 1).toLocaleString()} of {items.length.toLocaleString()}
          </p>
          <h2 title={item.name} className="type-finding line-clamp-5 lg:line-clamp-2 text-gray-900 [overflow-wrap:anywhere]">
            {item.name}
          </h2>
        </div>
        <Button variant="outline" size="sm" aria-pressed={isSelected} onClick={() => onToggle(item)} className="mr-1">
          <span className={cn('grid size-[18px] place-items-center rounded-xs border', isSelected ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-400 bg-white dark:border-control')}>
            {isSelected && <Check className="!size-3" />}
          </span>
          {isSelected ? 'Selected' : 'Select'}
        </Button>
        <Button variant="ghost" size="icon" aria-label="Previous image" title="Previous (left arrow)" aria-disabled={isFirst} onClick={previous} className="aria-disabled:opacity-40">
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Next image" title="Next (right arrow)" aria-disabled={isLast} onClick={next} className="aria-disabled:opacity-40">
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close" title="Close (Esc)" onClick={() => onClose(index)}>
          <X />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative grid min-h-0 min-w-0 flex-1 place-items-center bg-chip">
          <Stage key={item.path} item={item} />
          {!isFirst && <Ahead item={items[index - 1]} />}
          {!isLast && <Ahead item={items[index + 1]} />}
        </div>
        <aside aria-label="Details" className="max-h-[45%] shrink-0 overflow-y-auto border-rule max-lg:border-t lg:max-h-none lg:w-[380px] lg:border-l">
          <PanelStrip className="max-lg:hidden">
            <h3 className="type-column text-gray-600">Details</h3>
          </PanelStrip>
          <Details key={item.path} item={item} />
          <div className="px-4 pb-5 pt-1 sm:px-6">
            <Button variant="outline" size="sm" className="text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800" onClick={() => onDelete([item.path])}>
              <Trash2 />
              Delete
            </Button>
          </div>
        </aside>
      </div>
    </div>,
    document.body
  )
}
