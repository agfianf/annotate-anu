import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import type { ImageData } from '@/types/annotations'
import { Check } from '@/components/ui/icons'
import { useThumbnail } from '@/hooks/useThumbnail'

/** A job can have hundreds of images, so each picture is loaded when its row comes into view. */
function Picture({ image }: { image: ImageData }) {
  const element = useRef<HTMLSpanElement>(null)
  const [isSeen, setIsSeen] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return
      setIsSeen(true)
      observer.disconnect()
    })
    observer.observe(element.current!)
    return () => observer.disconnect()
  }, [])
  const url = useThumbnail(isSeen ? image : null)
  return <span ref={element} className="w-12 h-12 shrink-0 overflow-hidden rounded-(--kept-sm,2px) bg-gray-300">{url && <img src={url} alt="" className="w-full h-full object-cover" />}</span>
}

interface ImageSelectorModalProps {
  isOpen: boolean
  onClose: () => void
  images: ImageData[]
  onConfirm: (selectedImageIds: string[]) => void
  title?: string
}

export function ImageSelectorModal({
  isOpen,
  onClose,
  images,
  onConfirm,
  title = 'Select Images to Process',
}: ImageSelectorModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(images.map((img) => img.id)))

  const toggleImage = (id: string) => {
    const newSelected = new Set(selectedIds)
    if (newSelected.has(id)) {
      newSelected.delete(id)
    } else {
      newSelected.add(id)
    }
    setSelectedIds(newSelected)
  }

  const selectAll = () => {
    setSelectedIds(new Set(images.map((img) => img.id)))
  }

  const selectNone = () => {
    setSelectedIds(new Set())
  }

  const handleConfirm = () => {
    onConfirm(Array.from(selectedIds))
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="lg">
      <div className="space-y-4">
        {/* Action buttons */}
        <div className="flex items-center justify-between">
          <div className="flex gap-2">
            <button
              onClick={selectAll}
              className="px-3 py-1.5 text-sm glass hover:glass-strong text-gray-900 rounded-(--kept-sm,2px) transition-colors border border-gray-300"
            >
              Select All
            </button>
            <button
              onClick={selectNone}
              className="px-3 py-1.5 text-sm glass hover:glass-strong text-gray-900 rounded-(--kept-sm,2px) transition-colors border border-gray-300"
            >
              Select None
            </button>
          </div>
          <div className="text-sm text-gray-700">
            {selectedIds.size} of {images.length} selected
          </div>
        </div>

        {/* Image list */}
        <div className="max-h-96 overflow-y-auto space-y-2 border border-gray-200/50 rounded-(--kept-sm,2px) p-3 bg-white/30">
          {images.map((image) => {
            const isSelected = selectedIds.has(image.id)

            return (
              <div
                key={image.id}
                onClick={() => toggleImage(image.id)}
                className={`flex items-center gap-3 p-2 rounded-(--kept-sm,2px) cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-brand-100/60 border border-brand-400/50'
                    : 'bg-white/60 border border-gray-300 hover:bg-white/80'
                }`}
              >
                <div className={`flex-shrink-0 w-5 h-5 rounded-(--kept-sm,2px) border-2 flex items-center justify-center ${
                  isSelected ? 'bg-brand-600 border-brand-600' : 'border-gray-400 dark:border-control'
                }`}>
                  {isSelected && <Check className="w-3 h-3 text-white" />}
                </div>
                <Picture image={image} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-gray-900 truncate">{image.name}</div>
                  <div className="text-xs text-gray-700">
                    {image.width} × {image.height}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Confirm/Cancel buttons */}
        <div className="flex justify-end gap-3 pt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 glass hover:glass-strong text-gray-900 rounded-(--kept-sm,2px) transition-colors border border-gray-300"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={selectedIds.size === 0}
            className="px-4 py-2 bg-primary hover:bg-primary-hover disabled:bg-gray-400 disabled:opacity-50 disabled:cursor-not-allowed text-primary-foreground rounded-(--kept-sm,2px) transition-colors"
          >
            Process {selectedIds.size} Image{selectedIds.size !== 1 ? 's' : ''}
          </button>
        </div>
      </div>
    </Modal>
  )
}
