import { useCallback, useState } from 'react'
import toast from 'react-hot-toast'
import { ALLOWED_IMAGE_EXTENSIONS, getDisplayName, getRelativePath, isAllowedImageFile } from '../lib/file-utils'
import { plural } from '../lib/plural'
import type { ImageData } from '../types/annotations'

async function readSize(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Adds image files to the images stored in this browser. */
export function useImageUpload(images: ImageData[], addImage: (image: ImageData) => Promise<void>) {
  const [isUploading, setIsUploading] = useState(false)

  const upload = useCallback(async (files: File[]) => {
    const supported = files.filter(file => isAllowedImageFile(file.name))
    if (supported.length < files.length) {
      toast.error(`Skipped ${files.length - supported.length} file(s) with unsupported extensions. Supported: ${ALLOWED_IMAGE_EXTENSIONS.join(', ')}`, { duration: 5000 })
    }
    if (supported.length === 0) return

    setIsUploading(true)
    const known = new Set(images.map(image => image.displayName))
    let added = 0, existing = 0, unreadable = 0
    for (const [i, file] of supported.entries()) {
      const displayName = getDisplayName(file), relativePath = getRelativePath(file)
      if (known.has(displayName)) {
        existing++
        continue
      }
      try {
        const now = Date.now()
        await addImage({
          id: `${now}-${i}`, name: file.name, displayName, relativePath: relativePath === file.name ? undefined : relativePath,
          ...await readSize(file), blob: file, createdAt: now,
        })
        known.add(displayName)
        added++
      } catch (error) {
        console.error(`Failed to add ${file.name}:`, error)
        unreadable++
      }
    }
    setIsUploading(false)

    if (added > 0) toast.success(`Uploaded ${plural(added, 'image')}${supported.some(file => getRelativePath(file) !== file.name) ? ' from folder' : ''}`)
    if (existing > 0) toast(`Skipped ${plural(existing, 'image')} already here`)
    if (unreadable > 0) toast.error(`${plural(unreadable, 'image')} could not be read or stored`)
  }, [images, addImage])

  return { upload, isUploading }
}
