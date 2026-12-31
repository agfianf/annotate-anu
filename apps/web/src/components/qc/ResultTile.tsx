import { Link } from '@tanstack/react-router'
import { memo } from 'react'
import { Check, CheckSquare, Edit2, ImageOff } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { API_BASE_URL, imagesApi } from '@/lib/api-client'
import type { VerdictItem } from '@/lib/qc-client'
import { cn } from '@/lib/utils'
import { VerdictTag } from './verdicts'

const half = 'absolute inset-x-0 flex items-center justify-center gap-2 text-sm font-semibold text-white opacity-0 transition-opacity duration-100 focus-visible:opacity-100 focus-visible:-outline-offset-4 motion-reduce:transition-none [@media(hover:hover)]:group-hover:opacity-100'
/** Where nothing can hover, a small sign in each half says what a tap there does. */
const sign = 'pointer-events-none absolute right-1.5 hidden size-7 place-items-center rounded-xs bg-gray-950/60 text-white [@media(hover:none)]:grid'

interface ResultTileProps {
  item: VerdictItem
  sessionId: string
  width: number
  height: number
  isSelected: boolean
  /** Left out for people who may not judge. */
  onSelect?: (itemKey: string) => void
  onOpen: () => void
  /** The link to a crop holds only for a while. */
  onCropError: () => void
}

/** An image, or a crop, with its verdict. The upper half selects it, the lower half opens it in Annotation. */
export const ResultTile = memo(function ResultTile({ item, sessionId, width, height, isSelected, onSelect, onOpen, onCropError }: ResultTileProps) {
  const { item_key, image_id, job_id, filename, verdict, tag } = item
  const name = filename ?? 'This image is no longer in the project'
  const canSelect = onSelect !== undefined && image_id !== null
  const canOpen = image_id !== null && job_id !== null
  return (
    <li title={name} style={{ width, height }} className={cn('group relative shrink-0 overflow-hidden rounded-xs', isSelected && 'ring-3 ring-brand-500 dark:ring-brand-400')}>
      <Picture item={item} name={name} onCropError={onCropError} />
      {canSelect && (
        <button type="button" aria-pressed={isSelected} aria-label={`Select ${name}`} onClick={() => onSelect(item_key)} className={cn(half, 'top-0 bg-gray-950/45', canOpen ? 'h-1/2' : 'h-full')}>
          <CheckSquare className="size-[18px]" />
          {isSelected ? 'Selected' : 'Select'}
        </button>
      )}
      {canOpen && (
        <Link
          to="/annotation"
          // `from` and `session` tell the annotation page's back arrow where to return to.
          search={{ jobId: String(job_id), imageId: image_id, from: 'qc', session: sessionId }}
          onClick={onOpen}
          aria-label={`Open ${name} in Annotation`}
          className={cn(half, 'bottom-0 bg-gray-950/70', canSelect ? 'h-1/2' : 'h-full')}
        >
          <Edit2 className="size-[18px]" />
          {width < 190 ? 'Open' : 'Open in Annotation'}
        </Link>
      )}
      {/* Clear of the sign in the other corner, where there is one */}
      <span className={cn('pointer-events-none absolute left-1.5 top-1.5 flex max-w-[calc(100%-0.75rem)] [@media(hover:none)]:max-w-[calc(100%-3rem)]', isSelected && 'max-w-[calc(100%-3rem)]')}>
        <VerdictTag isOnPicture verdict={verdict} reason={tag} />
      </span>
      {isSelected ? (
        <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-xs bg-brand-600 text-white">
          <Check className="size-4" />
        </span>
      ) : (
        canSelect && <span aria-hidden="true" className={cn(sign, 'top-1.5 border-2 border-white')} />
      )}
      {canOpen && (
        <span aria-hidden="true" className={cn(sign, 'bottom-1.5')}>
          <Edit2 className="size-3.5" />
        </span>
      )}
    </li>
  )
})

function Picture({ item, name, onCropError }: { item: VerdictItem; name: string; onCropError: () => void }) {
  if (item.crop_url) return <img src={`${API_BASE_URL}${item.crop_url}`} alt={name} loading="lazy" onError={onCropError} className="size-full bg-gray-200 object-cover text-xs text-gray-600" />
  if (item.picture) return <Preview picture={item.picture} strokeWidth={1.4} className="size-full" />
  if (item.image_id && item.job_id && item.s3_key) return <JobPicture url={imagesApi.getImageUrl(item.s3_key, String(item.job_id), item.image_id)} name={name} />
  return <NoPicture name={name} />
}

/** An older server gives no picture with the results, but has one for the job. */
function JobPicture({ url, name }: { url: string; name: string }) {
  const { blobUrl, error } = useAuthenticatedImage(url)
  if (blobUrl) return <img src={blobUrl} alt={name} className="size-full object-cover" />
  return error ? <NoPicture name={name} /> : <span className="skeleton block size-full rounded-none" />
}

const NoPicture = ({ name }: { name: string }) => (
  <span className="flex size-full flex-col items-center justify-center gap-1.5 bg-gray-200 px-3 pt-5 text-center text-xs text-gray-600">
    <ImageOff className="size-5" />
    <span className="line-clamp-2 wrap-anywhere">{name}</span>
  </span>
)
