import { imagesApi } from '@/lib/api-client'
import { getAbsoluteThumbnailUrl } from '@/lib/data-management-client'
import type { PreviewPicture } from '@/lib/previews'
import type { QCItem } from '@/lib/qc-client'
import { smallPicture } from '@/lib/review-list'

const jobOf = (item: QCItem) => (item.job_id ? String(item.job_id) : undefined)

/** The image as it was uploaded. */
export const fullUrl = (item: QCItem) => imagesApi.getFullImageUrl(item.s3_key, jobOf(item), item.image_id)

const known = new WeakMap<QCItem, PreviewPicture>()

/** The small picture of an image, the same object every time. An older server names no thumbnail, but has one for the job. */
export function smallOf(item: QCItem): PreviewPicture {
  let picture = known.get(item)
  if (!picture) known.set(item, (picture = smallPicture(item, imagesApi.getImageUrl(item.s3_key, jobOf(item), item.image_id))))
  return picture
}

/** The address under which `Preview` loads the small picture, so that it is loaded once. */
export function smallUrl(item: QCItem): string | null {
  const url = getAbsoluteThumbnailUrl(smallOf(item).thumbnail_url)
  return url && `${url}${url.includes('?') ? '&' : '?'}size=1x`
}
