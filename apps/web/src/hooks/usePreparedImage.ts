import { useEffect } from 'react'
import { imageFile } from '../lib/image-file'
import { sam3Client } from '../lib/sam3-client'
import { PreparedImages, type PreparedKind, type PromptImage } from '../lib/sam3-prompt'
import type { ImageData } from '../types/annotations'

/** Someone who only passes by an image will not prompt it. */
const PAUSE = 300

const prepared = new PreparedImages()

/** Has SAM3 encode the image on screen before the first prompt, which takes most of that prompt's time. `kind` is null while no tool needs it. */
export function usePreparedImage(image: ImageData | undefined, kind: PreparedKind | null) {
  useEffect(() => {
    if (!image || !kind) return
    const left = new AbortController()
    const timer = setTimeout(() => {
      prepared.prepare(kind, image.id, async () => sam3Client.prepare(await imageFile(image, left.signal), kind === 'points', left.signal))
    }, PAUSE)
    return () => {
      clearTimeout(timer)
      left.abort()
    }
  }, [image, kind])
}

/** An image for a prompt: by its key when it is prepared, with the file to fall back to. */
export async function promptImage(image: ImageData, kind: PreparedKind): Promise<PromptImage> {
  return { image: () => imageFile(image), image_key: await prepared.key(kind, image.id) }
}
