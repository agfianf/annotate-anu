/**
 * The AnnotateANU logo, a cube of cobalt crystal. Everywhere the app shows its logo, it shows this.
 *
 * It is a picture of the 3D model, drawn for its size by `scripts/logo/render.mjs`. With `live` it becomes the model itself, which
 * turns and glints by itself, leans towards the pointer, spins on a press and can be dragged round. The picture stays where that is not possible: with reduced
 * motion, without WebGL, on a device that is too slow, below 96 pixels, and when the page has a live one already.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import type { CrystalScene } from './CrystalScene'
import type { Ground } from './model'

interface CrystalLogoProps {
  /** Its side in CSS pixels. A class may change it a little, such as `max-w-*` for a low screen. */
  size: number
  /** The page behind it. The glass is lit to stand out on it. */
  ground?: Ground
  live?: boolean
  className?: string
}

/** Below this side the symbols have fewer and heavier lines. */
const SMALL = 64
const WIDTHS = { small: [48, 96, 192], large: [256, 512, 1024] }

export function CrystalLogo({ size, ground = 'white', live = false, className = '' }: CrystalLogoProps) {
  const isCalm = useReducedMotion()
  const [isMoving, setIsMoving] = useState(false)
  const kind = size <= SMALL ? 'small' : 'large'
  const file = (width: number) => `/logo/${kind}-${ground}-${width}.webp`
  const canMove = live && !isCalm && size >= 96
  return (
    <span
      className={`crystal ${className}`}
      data-moving={canMove && isMoving}
      style={{ '--side': `${size}px`, '--crystal': `url(${file(WIDTHS[kind][1])})` } as CSSProperties}
    >
      <img src={file(WIDTHS[kind][1])} srcSet={WIDTHS[kind].map(width => `${file(width)} ${width}w`).join(', ')} sizes={`${size}px`} width={size} height={size} alt="" draggable={false} />
      {canMove && <Live ground={ground} onMoving={setIsMoving} />}
    </span>
  )
}

/** Browsers allow few WebGL contexts, and drop the oldest without a word. So a page has one live crystal. */
let isTaken = false

function Live({ ground, onMoving }: { ground: Ground; onMoving: (isMoving: boolean) => void }) {
  const host = useRef<HTMLButtonElement>(null)
  const scene = useRef<CrystalScene>(null)
  const first = useRef(ground)

  useEffect(() => {
    const button = host.current
    if (!button || isTaken) return
    isTaken = true
    const off = new AbortController(), { signal } = off
    let crystal: CrystalScene | null = null
    const stop = () => {
      if (signal.aborted) return
      off.abort()
      crystal?.dispose()
      crystal = scene.current = null
      button.replaceChildren()
      onMoving(false)
      isTaken = false
    }

    void import('./CrystalScene').then(({ CrystalScene }) => {
      if (signal.aborted) return
      // Its own canvas each time: one that has lost its context never gets another.
      const canvas = button.appendChild(document.createElement('canvas'))
      const made = new CrystalScene(canvas, first.current, {
        ready: () => {
          onMoving(true)
          made.shine()
        },
        fail: stop,
      })
      crystal = scene.current = made
      made.setSize(canvas.clientWidth)

      const sized = new ResizeObserver(() => made.setSize(canvas.clientWidth))
      let isOnScreen = false
      const seen = () => made.setSeen(isOnScreen && !document.hidden)
      const watched = new IntersectionObserver(([entry]) => {
        isOnScreen = entry.isIntersecting
        seen()
      })
      sized.observe(canvas)
      watched.observe(canvas)
      signal.addEventListener('abort', () => {
        sized.disconnect()
        watched.disconnect()
      })
      document.addEventListener('visibilitychange', seen, { signal })
      document.addEventListener('input', () => made.hold(), { passive: true, signal })

      let isOver = false
      const move = (event: PointerEvent) => {
        const box = canvas.getBoundingClientRect(), half = box.width / 2
        const x = (event.clientX - box.left - half) / half, y = (event.clientY - box.top - half) / half
        const isMouse = event.pointerType !== 'touch', away = Math.hypot(x, y)
        made.point(x, y, away < 2.2 && (isMouse || event.buttons > 0))
        if (isMouse && away < 0.92 && !isOver) made.shine()
        isOver = away < 0.92
      }
      window.addEventListener('pointermove', move, { passive: true, signal })
      document.documentElement.addEventListener('pointerleave', () => made.point(0, 0, false), { signal })
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0) return
        move(event)
        button.setPointerCapture(event.pointerId)
        made.press()
      }, { signal })
      button.addEventListener('pointerup', event => {
        made.release()
        if (event.pointerType === 'touch') made.point(0, 0, false)
      }, { signal })
      button.addEventListener('pointercancel', () => {
        made.cancel()
        made.point(0, 0, false)
      }, { signal })
      // A click without a pointer comes from the keyboard or a screen reader.
      button.addEventListener('click', event => {
        if (event.detail === 0) made.spin()
      }, { signal })
    }).catch(stop)
    return stop
  }, [onMoving])

  useEffect(() => scene.current?.setGround(ground), [ground])

  return <button ref={host} type="button" className="crystal-live" aria-label="Spin the AnnotateANU logo" />
}
