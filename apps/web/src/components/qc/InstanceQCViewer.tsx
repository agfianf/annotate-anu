import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ImageOff } from '@/components/ui/icons'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import type { QCItem } from '@/lib/qc-client'
import { labelKey } from '@/lib/review-list'
import { cn } from '@/lib/utils'
import { fullUrl, smallUrl } from './pictures'

/** Without a label the outline still needs a colour. */
const NO_LABEL_COLOR = '#6b7280'

interface ViewerProps {
  item: QCItem
  /** The others wait behind it, loaded and drawn, so that they can take its place at once. */
  isShown: boolean
  /** Whether the full image may load now. Once it has started, it goes on. */
  mayLoad: boolean
  /** Labels whose objects are not drawn. */
  hidden: ReadonlySet<string>
  /** The image is there, or it never will be. */
  onReady: (itemKey: string) => void
}

/**
 * One image to judge, as large as its box, with its outlines. The image uses object-contain and the SVG xMidYMid meet, so both are placed alike and the outlines fit. Until the full image is there, the small one of the film strip stands in for it.
 */
export const InstanceQCViewer = memo(function InstanceQCViewer({ item, isShown, mayLoad, hidden, onReady }: ViewerProps) {
  const [attempt, setAttempt] = useState(0)
  return <Layer key={attempt} item={item} isShown={isShown} mayLoad={mayLoad} hidden={hidden} onReady={onReady} onRetry={() => setAttempt(attempt + 1)} />
})

function Layer({ item, isShown, mayLoad, hidden, onReady, onRetry }: ViewerProps & { onRetry: () => void }) {
  const [hasStarted, setHasStarted] = useState(mayLoad)
  if (mayLoad && !hasStarted) setHasStarted(true)
  const full = useAuthenticatedImage(hasStarted ? fullUrl(item) : null)
  const small = useAuthenticatedImage(smallUrl(item))
  const image = useRef<HTMLImageElement>(null)
  const [isDrawn, setIsDrawn] = useState(false)
  const [isBroken, setIsBroken] = useState(false)
  // Only for an image whose size the server does not know.
  const [ownSize, setOwnSize] = useState<{ width: number; height: number } | null>(null)
  const { width, height } = item.width && item.height ? item : (ownSize ?? { width: 4, height: 3 })
  const hasFailed = isBroken || full.error !== null

  useEffect(() => {
    if (isDrawn || hasFailed) onReady(item.item_key)
  }, [isDrawn, hasFailed, onReady, item.item_key])

  const measure = (element: HTMLImageElement) => {
    if (!item.width || !item.height) setOwnSize({ width: element.naturalWidth, height: element.naturalHeight })
  }

  return (
    <div className={cn('absolute inset-0', !isShown && 'invisible')} aria-hidden={!isShown}>
      {!isDrawn && small.blobUrl && <img src={small.blobUrl} alt="" onLoad={(event) => measure(event.currentTarget)} className="absolute inset-0 size-full object-contain" />}
      {full.blobUrl && !isBroken && (
        <img
          ref={image}
          src={full.blobUrl}
          alt={item.filename}
          // Drawn together with the outlines on top of it, never a moment later.
          decoding="sync"
          onLoad={({ currentTarget }) => {
            measure(currentTarget)
            currentTarget.decode().then(
              () => setIsDrawn(true),
              () => setIsDrawn(true)
            )
          }}
          onError={() => setIsBroken(true)}
          className="absolute inset-0 size-full object-contain"
        />
      )}
      <Outlines item={item} width={width} height={height} hidden={hidden} isBare={!isDrawn && !small.blobUrl} />
      {hasFailed && isShown && (
        <p role="status" className="absolute inset-x-2 top-2 mx-auto flex w-fit max-w-full items-center gap-2.5 rounded-lg border border-gray-200 bg-white py-1.5 pl-3 pr-1.5 text-sm text-gray-800 shadow-lg">
          <ImageOff className="size-4 shrink-0" />
          <span className="min-w-0">{small.blobUrl ? 'Only a small copy of this image could be loaded.' : 'This image could not be loaded. You can still judge its outlines.'}</span>
          <Button variant="ghost" size="sm" className="h-8 px-2.5 text-brand-700" onClick={onRetry}>
            Try again
          </Button>
        </p>
      )}
    </div>
  )
}

const Outlines = memo(function Outlines({ item, width, height, hidden, isBare }: { item: QCItem; width: number; height: number; hidden: ReadonlySet<string>; isBare: boolean }) {
  // They arrive in shares of the image, from 0 to 1.
  const shapes = useMemo(
    () =>
      item.shapes.flatMap((shape): { id: string; color: string; label: string; points: string | null; box: [number, number, number, number] | null }[] => {
        const color = shape.label_color ?? NO_LABEL_COLOR
        const label = labelKey(shape)
        if (shape.type === 'polygon' && shape.polygon?.length) return [{ id: shape.id, color, label, points: shape.polygon.join(' '), box: null }]
        if (shape.type === 'bbox' && shape.bbox) return [{ id: shape.id, color, label, points: null, box: shape.bbox }]
        return []
      }),
    [item]
  )
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
      {isBare && <rect width={width} height={height} className="fill-gray-300" />}
      <g transform={`scale(${width} ${height})`} strokeWidth={2} strokeLinejoin="round" fillOpacity={0.16}>
        {shapes.map(({ id, color, label, points, box }) =>
          hidden.has(label) ? null : !box ? (
            <polygon key={id} points={points ?? ''} fill={color} stroke={color} vectorEffect="non-scaling-stroke" />
          ) : (
            <rect key={id} x={box[0]} y={box[1]} width={box[2] - box[0]} height={box[3] - box[1]} fill={color} stroke={color} vectorEffect="non-scaling-stroke" />
          )
        )}
      </g>
    </svg>
  )
})
