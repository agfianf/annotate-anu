import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronDown, FolderOpen, Upload } from '@/components/ui/icons'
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
      className="h-20 w-20 shrink-0 cursor-pointer rounded-xs border-2 border-dashed border-(--control-line) bg-white text-gray-600 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 focus-within:border-brand-600 focus-within:text-brand-700 flex flex-col items-center justify-center gap-1 transition-colors"
    >
      <Icon className="w-5 h-5" />
      <span className="text-xs">{folder ? 'Folder' : 'Files'}</span>
      <input type="file" accept={ALLOWED_IMAGE_EXTENSIONS.join(',')} multiple className="sr-only" onChange={choose} {...(folder ? { webkitdirectory: '' } : {})} />
    </label>
  )
}

export function ImageGallery({ images, currentImageId, store, stored, suggested, unsaved, isCollapsed, onToggle, onSelect, onVisibleChange, progress, local }: ImageGalleryProps) {
  const current = images.findIndex(image => image.id === currentImageId)
  return (
    <section aria-label="Image gallery" className={`shrink-0 border-t border-rule bg-white ${isCollapsed ? 'h-8' : 'h-32'}`}>
      <div className={`@container flex h-8 items-center gap-4 bg-band pr-4 ${isCollapsed ? '' : 'border-b border-rule'}`}>
        <button onClick={onToggle} aria-expanded={!isCollapsed} aria-label={isCollapsed ? 'Show the images' : 'Hide the images'} className="flex-1 h-full pl-4 flex items-center gap-2 whitespace-nowrap focus-visible:-outline-offset-2">
          <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${isCollapsed ? 'rotate-180' : ''}`} />
          <span className="type-column text-gray-600">Images</span>
        </button>
        {progress}
      </div>
      {!isCollapsed && (
        <div className="h-[95px] flex items-center px-4 gap-3">
          {local && <UploadButton onUpload={local.onUpload} />}
          {local && isFolderUploadSupported() && <UploadButton folder onUpload={local.onUpload} />}
          <Strip images={images} current={current} store={store} stored={stored} suggested={suggested} unsaved={unsaved} onSelect={onSelect} onRemove={local?.onRemove} onVisibleChange={onVisibleChange} />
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
