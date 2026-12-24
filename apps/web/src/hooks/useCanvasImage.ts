import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { ImageCache, type ImageStatus } from '../lib/image-cache'
import { imageBlob } from '../lib/image-file'
import { retried } from '../lib/retry'
import type { ImageData } from '../types/annotations'

export type CanvasImage = ImageBitmap | HTMLImageElement

/** About 400 MB of decoded images: eight of 4000 x 3000 pixels, or fifty of full HD. */
const MAX_PIXELS = 100_000_000

export const imageSize = (image: CanvasImage) =>
  image instanceof HTMLImageElement
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : { width: image.width, height: image.height }

/** Decodes without blocking the page. The fallback is for formats only <img> can read. */
async function decode(blob: Blob): Promise<CanvasImage> {
  try {
    return await createImageBitmap(blob)
  } catch {
    const url = URL.createObjectURL(blob)
    try {
      const image = new window.Image()
      image.src = url
      await image.decode()
      return image
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

/** The decoded images of a job: the one on screen and its neighbours. */
class CanvasImages extends ImageCache<CanvasImage> {
  private images = new Map<string, ImageData>()

  constructor() {
    super({
      load: async (id, signal) => decode(await retried(() => imageBlob(this.images.get(id)!, signal), signal)),
      pixels: image => image.width * image.height,
      release: image => { if (image instanceof ImageBitmap) image.close() },
      maxPixels: MAX_PIXELS,
    })
  }

  show(images: readonly ImageData[], currentImageId: string | null) {
    this.images = new Map(images.map(image => [image.id, image]))
    const position = images.findIndex(image => image.id === currentImageId)
    this.want(position < 0 ? [] : [0, 1, -1, 2].flatMap(step => images[position + step]?.id ?? []))
  }
}

interface CanvasImageState {
  image: CanvasImage | undefined
  status: ImageStatus
  retry: () => void
}

/** The current image, decoded and ready to draw. Its neighbours are prepared, so that going to the next image takes no time. */
export function useCanvasImage(images: readonly ImageData[], currentImageId: string | null): CanvasImageState {
  const [cache] = useState(() => new CanvasImages())
  useEffect(() => cache.show(images, currentImageId), [cache, images, currentImageId])
  useEffect(() => () => cache.clear(), [cache])

  return {
    image: useSyncExternalStore(cache.subscribe, () => cache.get(currentImageId)),
    status: useSyncExternalStore(cache.subscribe, () => cache.status(currentImageId)),
    retry: useCallback(() => { if (currentImageId) cache.retry(currentImageId) }, [cache, currentImageId]),
  }
}
