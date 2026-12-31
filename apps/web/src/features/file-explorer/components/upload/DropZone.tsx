import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useCallback, useRef } from 'react'
import { useDropzone } from 'react-dropzone'

interface DropZoneProps {
  onFilesAdded: (files: File[]) => void
  acceptedExtensions?: string[]
  /** One row, for when files have been added already. */
  isCompact?: boolean
}

export function DropZone({
  onFilesAdded,
  acceptedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'],
  isCompact = false,
}: DropZoneProps) {
  const folderInputRef = useRef<HTMLInputElement>(null)

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      onFilesAdded(acceptedFiles)
    },
    [onFilesAdded]
  )

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: {
      'image/*': acceptedExtensions,
    },
    multiple: true,
    noClick: true, // Disable click to allow custom buttons
    noKeyboard: true,
  })

  const handleFolderSelect = useCallback(() => {
    folderInputRef.current?.click()
  }, [])

  const handleFolderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files
      if (files && files.length > 0) {
        // Filter to accepted extensions
        const validFiles = Array.from(files).filter((file) => {
          const ext = '.' + file.name.split('.').pop()?.toLowerCase()
          return acceptedExtensions.includes(ext)
        })
        onFilesAdded(validFiles)
      }
      // Reset input to allow re-selecting the same folder
      e.target.value = ''
    },
    [acceptedExtensions, onFilesAdded]
  )

  return (
    <div
      {...getRootProps()}
      className={cn(
        'rounded-xs border border-dashed text-center transition-colors duration-150',
        isCompact ? 'px-4 py-2.5' : 'px-6 py-10',
        isDragActive ? 'border-brand-500 bg-brand-50' : 'border-(--control-line)'
      )}
    >
      <input {...getInputProps()} aria-label="Choose image files" />
      {/* Hidden folder input with webkitdirectory */}
      <input
        ref={folderInputRef}
        type="file"
        className="hidden"
        onChange={handleFolderChange}
        aria-label="Choose a folder of images"
        webkitdirectory=""
        multiple
      />
      <div className={cn('flex items-center justify-center gap-x-4 gap-y-3', isCompact ? 'flex-wrap' : 'flex-col')}>
        <p className="text-sm font-medium text-gray-800">
          {isDragActive ? 'Drop the images here' : isCompact ? 'Drop more images here, or' : 'Drop images or a folder here, or'}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={open}>
            Choose files
          </Button>
          <Button variant="outline" size="sm" onClick={handleFolderSelect}>
            Choose a folder
          </Button>
        </div>
        {!isCompact && (
          <p className="text-xs text-gray-600">
            {acceptedExtensions.map((extension) => extension.slice(1).toUpperCase()).join(', ')}
          </p>
        )}
      </div>
    </div>
  )
}
