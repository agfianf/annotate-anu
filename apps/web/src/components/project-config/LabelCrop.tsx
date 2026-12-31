import { ImageOff } from '@/components/ui/icons'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { getAbsoluteThumbnailUrl } from '@/lib/data-management-client'
import type { LabelExample } from '@/lib/project-config'
import { cn } from '@/lib/utils'
import { cutRound, isColor, thumbnailFor } from './config-logic'

interface LabelCropProps {
  /** Undefined while it loads. */
  example: LabelExample | undefined
  color: string
  /** The size it is drawn for. It may be stretched with `className`, in the same proportions. */
  width: number
  height: number
  room?: number
  strokeWidth?: number
  /** Without one the picture is decoration. */
  label?: string
  className?: string
}

/** The part of a picture round one shape, with the outline of the shape in the colour of its label. */
export function LabelCrop({ example, color, width, height, room = 1.25, strokeWidth = 1.4, label, className }: LabelCropProps) {
  const picture = { width: example?.picture.width || 4, height: example?.picture.height || 3 }
  const cut = example && cutRound(picture, example.box, { width, height, room })
  const url = getAbsoluteThumbnailUrl(example?.picture.thumbnail_url ?? null)
  const size = cut && thumbnailFor(cut.width, picture.width, width * Math.min(window.devicePixelRatio || 1, 2))
  const { blobUrl, isLoading, error } = useAuthenticatedImage(url && `${url}${url.includes('?') ? '&' : '?'}size=${size}`)
  const outline = { fill: isColor(color) ? color : 'none', stroke: isColor(color) ? color : 'none', fillOpacity: 0.14, strokeWidth, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' } as const

  return (
    <span className={cn('relative block shrink-0 overflow-hidden rounded-xs bg-gray-200 ring-1 ring-rule', (!example || isLoading) && 'animate-pulse motion-reduce:animate-none', className)}>
      {example && cut && blobUrl && (
        <svg {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} viewBox={`${cut.x} ${cut.y} ${cut.width} ${cut.height}`} preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
          <image href={blobUrl} width={picture.width} height={picture.height} preserveAspectRatio="none" />
          {example.points ? (
            <polygon {...outline} points={example.points.map(([x, y]) => `${x * picture.width},${y * picture.height}`).join(' ')} />
          ) : (
            <rect
              {...outline}
              x={example.box.x_min * picture.width}
              y={example.box.y_min * picture.height}
              width={(example.box.x_max - example.box.x_min) * picture.width}
              height={(example.box.y_max - example.box.y_min) * picture.height}
            />
          )}
        </svg>
      )}
      {error && <ImageOff aria-hidden="true" className="absolute inset-0 m-auto size-1/4 max-h-6 min-h-3 max-w-6 min-w-3 text-gray-500" />}
    </span>
  )
}
