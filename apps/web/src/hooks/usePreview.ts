import { useEffect, useState } from 'react'
import type { ImageData } from '../types/annotations'
import { useThumbnail } from './useThumbnail'

/** How much the shape of the small picture may differ, which rounding does. A picture that lies on its side differs by more. */
const TOLERANCE = 0.02

/** The small picture of a job's image, to look at until the image itself has arrived. Pass null when it is not needed. */
export function usePreview(image: ImageData | null): HTMLImageElement | undefined {
  const url = useThumbnail(image?.jobId ? image : null)
  const [decoded, setDecoded] = useState<{ url: string; picture: HTMLImageElement } | null>(null)
  useEffect(() => {
    if (!url) return
    let isOver = false
    const picture = new window.Image()
    picture.src = url
    // Without it, the canvas only stays empty a little longer
    picture.decode().then(() => { if (!isOver) setDecoded({ url, picture }) }, () => {})
    return () => { isOver = true }
  }, [url])
  if (!image || !url || decoded?.url !== url) return undefined
  const { naturalWidth, naturalHeight } = decoded.picture
  const difference = (naturalWidth * image.height) / (naturalHeight * image.width) - 1
  return Math.abs(difference) < TOLERANCE ? decoded.picture : undefined
}
