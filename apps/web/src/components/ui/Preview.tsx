import { ImageOff } from '@/components/ui/icons'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { getAbsoluteThumbnailUrl } from '@/lib/data-management-client'
import type { PreviewPicture } from '@/lib/previews'
import { cn } from '@/lib/utils'

interface PreviewProps {
  /** Undefined while it loads, null when there is none. */
  picture: PreviewPicture | null | undefined
  /** Thumbnail size: 1x is 256 px, 2x 512 px, 3x 768 px, 4x 1024 px wide. */
  size?: '1x' | '2x' | '3x' | '4x'
  /** Draws no outlines, for very small pictures. */
  isPlain?: boolean
  /** Draws them as suggestions: in dashes on a white line, as on the annotation page and in Explore. */
  isDashed?: boolean
  /** Shows the whole picture instead of filling the box. */
  isWhole?: boolean
  /** Of the outlines, in pixels. */
  strokeWidth?: number
  className?: string
}

const withSize = (url: string, size: string) => `${url}${url.includes('?') ? '&' : '?'}size=${size}`

/** A picture that fills its box, cut at the edges, with the outlines of its annotations. Give the box a size with `className`. */
export function Preview({ picture, size = '2x', isPlain, isDashed, isWhole, strokeWidth = 1.75, className }: PreviewProps) {
  const url = getAbsoluteThumbnailUrl(picture?.thumbnail_url ?? null)
  const { blobUrl, isLoading, error } = useAuthenticatedImage(url && withSize(url, size))
  const width = picture?.width || 4
  const height = picture?.height || 3
  const summary = isPlain ? null : picture?.annotation_summary
  const polygons = summary?.polygons ?? []
  // Without those of the outlines, which the server leaves out.
  const boxes = summary?.bboxes ?? []
  const dashes = isDashed ? `${3 * strokeWidth} ${2 * strokeWidth}` : undefined

  return (
    <span className={cn('relative block overflow-hidden bg-gray-200', (picture === undefined || isLoading) && 'animate-pulse motion-reduce:animate-none', className)}>
      {picture && blobUrl && (
        <svg role="img" aria-label={picture.filename} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={isWhole ? 'xMidYMid meet' : 'xMidYMid slice'} className="absolute inset-0 size-full">
          <image href={blobUrl} width={width} height={height} preserveAspectRatio="none" />
          <g transform={`scale(${width} ${height})`} strokeWidth={strokeWidth} strokeLinejoin="round">
            {isDashed && (
              <g fill="none" stroke="white" strokeOpacity={0.8}>
                {polygons.map(({ points }, index) => (
                  <polygon key={index} points={points.join(' ')} vectorEffect="non-scaling-stroke" />
                ))}
                {boxes.map(({ x_min, y_min, x_max, y_max }, index) => (
                  <rect key={index} x={x_min} y={y_min} width={x_max - x_min} height={y_max - y_min} vectorEffect="non-scaling-stroke" />
                ))}
              </g>
            )}
            {polygons.map(({ points, label_color }, index) => (
              <polygon key={index} points={points.join(' ')} stroke={label_color} fill={label_color} fillOpacity={0.22} strokeDasharray={dashes} vectorEffect="non-scaling-stroke" />
            ))}
            {boxes.map(({ x_min, y_min, x_max, y_max, label_color }, index) => (
              <rect key={index} x={x_min} y={y_min} width={x_max - x_min} height={y_max - y_min} stroke={label_color} fill={label_color} fillOpacity={0.12} strokeDasharray={dashes} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        </svg>
      )}
      {picture && error && <ImageOff role="img" aria-label={`${picture.filename} could not be loaded`} className="absolute inset-0 m-auto size-1/4 max-h-6 min-h-3 max-w-6 min-w-3 text-gray-500" />}
    </span>
  )
}
