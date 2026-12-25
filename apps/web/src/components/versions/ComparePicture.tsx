import { ImageOff } from '@/components/ui/icons'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { getAbsoluteThumbnailUrl } from '@/lib/data-management-client'
import type { ImageComparison, VersionShape } from '@/lib/dataset-versions-client'
import { cn } from '@/lib/utils'

interface ComparePictureProps {
  image: ImageComparison
  /** The labels that are the same in both versions. */
  same: VersionShape[]
  /** Those that differ, drawn on top. */
  changed: VersionShape[]
  isFaded: boolean
  colours: ReadonlyMap<string, string>
}

function Shapes({ shapes, colours, strokeWidth, opacity, fillOpacity }: { shapes: VersionShape[]; colours: ReadonlyMap<string, string>; strokeWidth: number; opacity: number; fillOpacity: number }) {
  return (
    <g strokeWidth={strokeWidth} strokeOpacity={opacity} fillOpacity={fillOpacity} strokeLinejoin="round">
      {shapes.map(({ label, polygon, box }, i) => {
        const colour = colours.get(label) ?? DEFAULT_TAG_COLOR
        if (polygon) return <polygon key={i} points={polygon.join(' ')} stroke={colour} fill={colour} vectorEffect="non-scaling-stroke" />
        return box && <rect key={i} x={box[0]} y={box[1]} width={box[2] - box[0]} height={box[3] - box[1]} stroke={colour} fill={colour} vectorEffect="non-scaling-stroke" />
      })}
    </g>
  )
}

/** What is left of the screen beside the bars, the changes and the other images. */
const HIGHEST = 'max(240px, 100dvh - 392px)'

/** The image of one version, whole. What differs is drawn strong, and the rest thin when `isFaded`. */
export function ComparePicture({ image, same, changed, isFaded, colours }: ComparePictureProps) {
  const url = getAbsoluteThumbnailUrl(image.thumbnail_url)
  const { blobUrl, isLoading, error } = useAuthenticatedImage(url && `${url}?size=4x`)
  const width = image.width || 4
  const height = image.height || 3
  return (
    <span
      className={cn('relative block overflow-hidden rounded-lg bg-gray-200', isLoading && 'animate-pulse motion-reduce:animate-none')}
      style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${width / height} * ${HIGHEST})` }}
    >
      <svg role="img" aria-label={image.filename} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 size-full">
        {blobUrl && <image href={blobUrl} width={width} height={height} preserveAspectRatio="none" />}
        <g transform={`scale(${width} ${height})`}>
          <Shapes shapes={same} colours={colours} strokeWidth={isFaded ? 1 : 2} opacity={isFaded ? 0.55 : 1} fillOpacity={isFaded ? 0 : 0.18} />
          <Shapes shapes={changed} colours={colours} strokeWidth={3} opacity={1} fillOpacity={0.32} />
        </g>
      </svg>
      {error && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-gray-600">
          <ImageOff className="size-6" />
          The image could not be loaded
        </span>
      )}
    </span>
  )
}
