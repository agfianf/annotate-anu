import type { ImageData } from '../types/annotations'
import { getAccessToken, imagesApi } from './api-client'
import { fetchImageAsBlob } from './image-fetch'
import { RecentBlobs } from './recent-blobs'

/** The files used last, because the canvas and the tools of a model want the same one shortly after each other and asking the server whether it changed takes as long as any request. */
const recent = new RecentBlobs(6, 64 * 1024 * 1024)

/** The original file of an image, from the API for a job's image and from the browser's storage otherwise. */
export async function imageBlob(image: ImageData, signal?: AbortSignal): Promise<Blob> {
  if (image.s3Key && image.jobId && image.jobImageId) {
    const url = imagesApi.getFullImageUrl(image.s3Key, image.jobId.toString(), image.jobImageId)
    // Whoever signs in next asks for it with their own rights
    const key = `${getAccessToken() ?? ''} ${url}`
    const kept = recent.get(key)
    if (kept) return kept
    const blob = await fetchImageAsBlob(url, signal)
    recent.set(key, blob)
    return blob
  }
  if (image.blob?.size) return image.blob
  throw new Error('No valid image data available')
}

/** The same as a file, which is what the model endpoints take. */
export async function imageFile(image: ImageData, signal?: AbortSignal): Promise<File> {
  const blob = await imageBlob(image, signal)
  return new File([blob], image.name, { type: blob.type || 'image/jpeg' })
}
