import { useEffect, useState } from 'react'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { imagesApi } from '@/lib/api-client'
import type { ImageData } from '@/types/annotations'

/** Address of the small picture: from the API for a job, from the stored file otherwise. Null while there is none, or no image. */
export function useThumbnail(image: ImageData | null): string | null {
  const remote = image?.s3Key && image.jobId && image.jobImageId ? imagesApi.getImageUrl(image.s3Key, `${image.jobId}`, image.jobImageId) : null
  const blob = image?.blob
  const { blobUrl } = useAuthenticatedImage(remote)
  const [local, setLocal] = useState<string | null>(null)
  useEffect(() => {
    if (remote || !blob?.size) return
    const url = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only as long as this effect
    setLocal(url)
    return () => URL.revokeObjectURL(url)
  }, [remote, blob])
  return remote ? blobUrl : local
}
