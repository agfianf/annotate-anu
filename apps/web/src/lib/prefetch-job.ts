/** What the annotation page needs to show a job, asked for before the page is there. */

import type { QueryClient } from '@tanstack/react-query'
import { prefetchImage } from '../hooks/useAuthenticatedImage'
import { imagesApi } from './api-client'
import { jobDetailQuery, jobImagesQuery } from './queries'

/** Only reads: this runs when the pointer rests on a link, and a job is started by the page that opens it. */
export async function prefetchJob(client: QueryClient, jobId: string, imageId?: string) {
  void client.prefetchQuery(jobDetailQuery(jobId))
  const images = await client.fetchQuery(jobImagesQuery(jobId)).catch(() => [])
  const first = images.find(({ id, shared_image_id }) => imageId !== undefined && (id === imageId || shared_image_id === imageId)) ?? images[0]
  // The small picture stands in for the image while that is on its way
  if (first) prefetchImage(imagesApi.getImageUrl(first.s3_key, String(first.job_id), first.id))
}
