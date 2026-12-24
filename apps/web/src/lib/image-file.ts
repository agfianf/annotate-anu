import type { ImageData } from '../types/annotations'
import { imagesApi } from './api-client'
import { fetchImageAsBlob } from './image-fetch'

/** The original file of an image, from the API for a job's image and from the browser's storage otherwise. */
export async function imageBlob(image: ImageData, signal?: AbortSignal): Promise<Blob> {
  if (image.s3Key && image.jobId && image.jobImageId) {
    return fetchImageAsBlob(imagesApi.getFullImageUrl(image.s3Key, image.jobId.toString(), image.jobImageId), signal)
  }
  if (image.blob?.size) return image.blob
  throw new Error('No valid image data available')
}

/** The same as a file, which is what the model endpoints take. */
export async function imageFile(image: ImageData, signal?: AbortSignal): Promise<File> {
  const blob = await imageBlob(image, signal)
  return new File([blob], image.name, { type: blob.type || 'image/jpeg' })
}
