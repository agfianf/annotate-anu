import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronDown, ChevronLeft, ChevronRight, FolderOpen, Upload } from '@/components/ui/icons'
import type { ImageSaveState } from '@/hooks/useAutoSave'
import type { AnnotationStore } from '@/lib/annotation-store'
import { ALLOWED_IMAGE_EXTENSIONS, isFolderUploadSupported } from '@/lib/file-utils'
import type { ImageData } from '@/types/annotations'
import { ImageThumbnail } from './ImageThumbnail'

const THUMBNAIL = 86
const STEP = THUMBNAIL + 12

interface ImageGalleryProps {
  images: ImageData[]
  currentImageId: string | null
  store: AnnotationStore
  /** How many annotations the server has, by image. */
  stored: ReadonlyMap<string, number>
  /** How many suggestions are open, by image. */
  suggested: ReadonlyMap<string, number>
  unsaved: ReadonlyMap<string, ImageSaveState>
  isCollapsed: boolean
  onToggle: () => void
  onSelect: (imageId: string) => void
  /** Called with the images whose thumbnails are on screen. */
  onVisibleChange: (imageIds: string[]) => void
  /** How far the job is, beside the title. */
  progress?: ReactNode
  /** Images can be added and removed only when they are stored in this browser. */
  local?: { onUpload: (files: File[]) => void; onRemove: (image: ImageData) => void }
}

function UploadButton({ folder = false, onUpload }: { folder?: boolean; onUpload: (files: File[]) => void }) {
  const Icon = folder ? FolderOpen : Upload
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    onUpload([...event.target.files ?? []])
    event.target.value = ''
  }
  return (
    <label
      title={folder ? 'Upload entire folder of images' : 'Upload image files'}
      className="h-20 w-20 shrink-0 cursor-pointer rounded border-2 border-dashed border-gray-300 bg-white text-gray-600 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 focus-within:border-brand-600 focus-within:text-brand-700 flex flex-col items-center justify-center gap-1 transition-colors"
    >
      <Icon className="w-5 h-5" />
      <span className="text-xs">{folder ? 'Folder' : 'Files'}</span>
      <input type="file" accept={ALLOWED_IMAGE_EXTENSIONS.join(',')} multiple className="sr-only" onChange={choose} {...(folder ? { webkitdirectory: '' } : {})} />
    </label>
  )
}

const arrowClass = 'p-2 shrink-0 bg-white hover:bg-gray-100 disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed text-gray-900 rounded transition-colors border border-gray-300'

export function ImageGallery({ images, currentImageId, store, stored, suggested, unsaved, isCollapsed, onToggle, onSelect, onVisibleChange, progress, local }: ImageGalleryProps) {
  const current = images.findIndex(image => image.id === currentImageId)
  return (
    <section aria-label="Image gallery" className={`shrink-0 glass border-t border-gray-200 ${isCollapsed ? 'h-8' : 'h-32'}`}>
      <div className="h-8 pr-4 flex items-center gap-4 text-xs">
        <button onClick={onToggle} aria-expanded={!isCollapsed} className="flex-1 min-w-0 h-full pl-4 flex items-center gap-2 whitespace-nowrap hover:bg-gray-100/50 transition-colors">
          <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${isCollapsed ? 'rotate-180' : ''}`} />
          <span className="font-medium text-gray-700">Image gallery</span>
          <span className="text-gray-600">({images.length} images)</span>
        </button>
        {progress}
        {current >= 0 && <span className="text-brand-700 font-medium tabular-nums">{current + 1} / {images.length}</span>}
      </div>
      {!isCollapsed && (
        <div className="h-24 flex items-center px-4 gap-3">
          <button className={arrowClass} disabled={current <= 0} onClick={() => onSelect(images[current - 1].id)} title="Previous image (D)" aria-label="Previous image"><ChevronLeft className="w-5 h-5" /></button>
          {local && <UploadButton onUpload={local.onUpload} />}
          {local && isFolderUploadSupported() && <UploadButton folder onUpload={local.onUpload} />}
          <Strip images={images} current={current} store={store} stored={stored} suggested={suggested} unsaved={unsaved} onSelect={onSelect} onRemove={local?.onRemove} onVisibleChange={onVisibleChange} />
          <button className={arrowClass} disabled={current >= images.length - 1} onClick={() => onSelect(images[current + 1].id)} title="Next image (F)" aria-label="Next image"><ChevronRight className="w-5 h-5" /></button>
        </div>
      )}
    </section>
  )
}

/** The thumbnails around the current image, which stays in the middle. Only those in view exist and are loaded. */
function Strip({ images, current, store, stored, suggested, unsaved, onSelect, onRemove, onVisibleChange }: Pick<ImageGalleryProps, 'images' | 'store' | 'stored' | 'suggested' | 'unsaved' | 'onSelect' | 'onVisibleChange'> & {
  current: number
  onRemove?: (image: ImageData) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const position = useRef(-1)
  useLayoutEffect(() => {
    const element = strip.current!
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // So much room at both ends that the first and the last image can be in the middle as well
  const margin = Math.max(0, (width - THUMBNAIL) / 2)
  // eslint-disable-next-line react-hooks/incompatible-library -- nothing the virtualizer returns is passed on to a memoised component
  const virtualizer = useVirtualizer({
    horizontal: true,
    count: width > 0 ? images.length : 0,
    getScrollElement: () => strip.current,
    estimateSize: () => STEP,
    getItemKey: index => images[index].id,
    paddingStart: margin,
    paddingEnd: margin,
    initialOffset: Math.max(0, current) * STEP,
    overscan: 2,
  })
  const items = virtualizer.getVirtualItems()

  useLayoutEffect(() => {
    if (current < 0 || width === 0) return
    const distance = Math.abs(current - position.current)
    // A single step glides, so that one sees where it goes; anything farther jumps instead of loading all in between
    const glides = position.current >= 0 && distance === 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches
    position.current = current
    strip.current!.scrollTo({ left: current * STEP, behavior: glides ? 'smooth' : 'instant' })
  }, [current, width])

  // With the focus in the strip it moves along with the current image
  useEffect(() => {
    const element = strip.current!
    if (!element.contains(document.activeElement)) return
    const id = images[current]?.id
    if (id) element.querySelector<HTMLElement>(`[data-image="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }, [images, current])

  const [first, last] = [items[0]?.index ?? 0, items.at(-1)?.index ?? -1]
  useEffect(() => {
    onVisibleChange(images.slice(first, last + 1).map(image => image.id))
  }, [images, first, last, onVisibleChange])

  const onKeyDown = (event: KeyboardEvent) => {
    const target = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: images.length - 1 }[event.key]
    if (target === undefined || !images[target]) return
    event.preventDefault()
    onSelect(images[target].id)
  }

  return (
    <div ref={strip} onKeyDown={onKeyDown} className="relative flex-1 min-w-0 h-full overflow-x-auto overflow-y-hidden">
      <div className="h-full" style={{ width: virtualizer.getTotalSize() }}>
        {items.map(({ index, key, start }) => {
          const image = images[index]
          return (
            <div key={key} className="absolute top-1/2 -mt-[45px]" style={{ left: start }}>
              <ImageThumbnail
                image={image} position={index + 1} isCurrent={index === current} store={store} stored={stored.get(image.id)} suggested={suggested.get(image.id)} unsaved={unsaved.get(image.id)}
                onSelect={() => onSelect(image.id)} onRemove={onRemove && (() => onRemove(image))}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
