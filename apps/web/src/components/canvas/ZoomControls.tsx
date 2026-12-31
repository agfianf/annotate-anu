import { useEffect, useLayoutEffect, useRef, type PointerEvent } from 'react'
import { Minus, Plus } from '@/components/ui/icons'
import type { CanvasImage } from '@/hooks/useCanvasImage'
import type { Size } from './geometry'
import { useObservablePart } from './observable'
import type { CanvasView } from './view'

/** From this zoom on much of the image is out of sight, and the small map helps to find the way. */
const MAP_FROM = 1.5
const MAP_SIZE = 168

interface ZoomControlsProps {
  view: CanvasView
  image: CanvasImage | undefined
  size: Size
}

const button = 'h-7 min-w-7 px-1.5 grid place-items-center rounded-xs text-[#e5e7eb] hover:bg-[#2a2a30] hover:text-[#ffffff] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#ffffff]'

/** In the corner of the canvas: how large the image is shown, and with it zoomed in a map to move around on. */
export function ZoomControls({ view, image, size }: ZoomControlsProps) {
  const isMapShown = useObservablePart(view, ({ zoom }) => zoom > MAP_FROM)
  const percent = useObservablePart(view, ({ scale }) => Math.round(scale * 100))
  return (
    <div className="absolute bottom-3 left-3 flex flex-col items-start gap-2">
      {isMapShown && image && <Minimap view={view} image={image} size={size} />}
      <div role="group" aria-label="Zoom" className="flex items-center gap-0.5 p-0.5 rounded-xs bg-[#0e0e10]/90 text-xs font-medium shadow-lg shadow-black/35">
        <button type="button" onClick={() => view.zoomTo(view.get().zoom / 1.25)} className={button} title="Smaller (-)" aria-label="Show the image smaller"><Minus className="w-3.5 h-3.5" /></button>
        <button type="button" onClick={() => view.reset()} className={`${button} w-12 tabular-nums`} title="Fit the image to the screen (0)" aria-label={`${percent}% of its real size. Fit to the screen`}>{percent}%</button>
        <button type="button" onClick={() => view.zoomTo(view.get().zoom * 1.25)} className={button} title="Larger (+)" aria-label="Show the image larger"><Plus className="w-3.5 h-3.5" /></button>
        <span className="w-px h-4 bg-[#3a3a41]" />
        <button type="button" onClick={() => view.showRealSize()} className={button} title="Real size: one pixel of the image on one of the screen" aria-label="Real size">1:1</button>
      </div>
    </div>
  )
}

/** The whole image with a frame around what is in sight. A press or drag on it goes there. */
function Minimap({ view, image, size }: { view: CanvasView; image: CanvasImage; size: Size }) {
  const picture = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const factor = MAP_SIZE / Math.max(size.width, size.height)
  const width = Math.max(1, Math.round(size.width * factor)), height = Math.max(1, Math.round(size.height * factor))

  useEffect(() => {
    const canvas = picture.current!
    const density = Math.min(2, devicePixelRatio)
    canvas.width = width * density
    canvas.height = height * density
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'medium'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  }, [image, width, height])

  // Written straight to the element, because it changes with every step of a pan
  useLayoutEffect(() => {
    const place = () => {
      const from = view.toImage({ x: 0, y: 0 }), to = view.toImage({ x: view.canvas.width, y: view.canvas.height })
      const left = Math.max(0, from.x * factor), top = Math.max(0, from.y * factor)
      const { style } = frame.current!
      style.transform = `translate(${left}px, ${top}px)`
      style.width = `${Math.max(4, Math.min(width, to.x * factor) - left)}px`
      style.height = `${Math.max(4, Math.min(height, to.y * factor) - top)}px`
    }
    place()
    return view.subscribe(place)
  }, [view, factor, width, height])

  const go = (event: PointerEvent<HTMLDivElement>) => {
    const { left, top } = picture.current!.getBoundingClientRect()
    view.keepMoving(150)
    view.centre({ x: (event.clientX - left) / factor, y: (event.clientY - top) / factor })
  }
  return (
    <div
      data-minimap aria-hidden="true" title="Press or drag to move around"
      className="relative overflow-hidden rounded-xs border border-[#ffffff]/40 bg-[#000000] shadow-lg shadow-black/35 cursor-crosshair touch-none"
      style={{ width, height, boxSizing: 'content-box' }}
      onPointerDown={event => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        go(event)
      }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) go(event) }}
    >
      <canvas ref={picture} className="block w-full h-full" />
      <div ref={frame} className="absolute left-0 top-0 border-2 border-brand-500 shadow-[0_0_0_999px_rgb(0_0_0/0.45)] pointer-events-none" />
    </div>
  )
}
