/**
 * The AnnotateANU logo, a cube of cobalt crystal. Everywhere the app shows its logo, it shows this.
 *
 * It is a picture of the 3D model, drawn for its size by `scripts/logo/render.mjs`. With `live` it becomes the model itself, which
 * turns and glints by itself, leans towards the pointer, spins on a press and can be dragged round. Without WebGL, or on a device that
 * is too slow even for the cheapest version, a video of one turn takes its place. The picture stays with reduced motion, and when the
 * page has two live ones already.
 *
 * A small live one is part of the link or button around it. It has no press of its own, spins when that is clicked, and looks at a
 * pointer from further away, because there is so little of it to point at.
 */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useTheme } from '@/hooks/useTheme'
import type { CrystalScene } from './CrystalScene'
import type { Ground } from './model'

interface CrystalLogoProps {
  /** Its side in CSS pixels. A class may change it a little, such as `max-w-*` for a low screen. */
  size: number
  live?: boolean
  /** Whether the live one may turn by itself. */
  turning?: boolean
  /** Whether the live one is hidden by something else on the page, so that it need not be drawn. */
  hidden?: boolean
  /** Light passes through the live one when this becomes something else. */
  shineOn?: string | null
  className?: string
}

/** Below this side the symbols have fewer and heavier lines. */
const SMALL = 64
const WIDTHS = { small: [48, 96, 192], large: [256, 512, 1024] }

export function CrystalLogo({ size, live = false, turning = true, hidden = false, shineOn = null, className = '' }: CrystalLogoProps) {
  const isCalm = useReducedMotion()
  // The glass is lit to stand out on the page behind it.
  const ground: Ground = useTheme().theme === 'dark' ? 'black' : 'white'
  const [isMoving, setIsMoving] = useState(false)
  const [isFilm, setIsFilm] = useState(false)
  const kind = size <= SMALL ? 'small' : 'large'
  const file = (width: number) => `/logo/${kind}-${ground}-${width}.webp`
  const canMove = live && !isCalm
  return (
    <span
      className={`crystal ${className}`}
      data-moving={canMove && isMoving}
      style={{ '--side': `${size}px`, '--crystal': `url(${file(WIDTHS[kind][1])})` } as CSSProperties}
    >
      <img src={file(WIDTHS[kind][1])} srcSet={WIDTHS[kind].map(width => `${file(width)} ${width}w`).join(', ')} sizes={`${size}px`} width={size} height={size} alt="" draggable={false} />
      {canMove && !isFilm && <Live isSmall={kind === 'small'} ground={ground} turning={turning} hidden={hidden} shineOn={shineOn} onMoving={setIsMoving} onFail={() => setIsFilm(CAN_FILM && ground === 'white')} />}
      {canMove && isFilm && <Film isPlaying={turning && !hidden} onMoving={setIsMoving} />}
    </span>
  )
}

/** Safari plays this kind of video too, but black where it should be clear. It always has WebGL, so it can do without. */
const CAN_FILM = typeof HTMLVideoElement !== 'undefined' && !('webkitPresentationMode' in HTMLVideoElement.prototype)

function Film({ isPlaying, onMoving }: { isPlaying: boolean; onMoving: (isMoving: boolean) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    // Without permission to play, the picture stays.
    if (isPlaying) void video.current?.play().catch(() => {})
    else video.current?.pause()
  }, [isPlaying])
  useEffect(() => () => onMoving(false), [onMoving])
  return <video ref={video} className="crystal-film" src="/logo/turn-white.webm" muted loop playsInline disablePictureInPicture aria-hidden="true" onPlaying={() => onMoving(true)} />
}

/** Browsers allow few WebGL contexts, and drop the oldest without a word. So a page has few live crystals, and only those that were seen. */
const MOST = 2
let taken = 0
/** How far from the middle a pointer is noticed, in halves of the side. */
const NOTICE = { small: 18, large: 2.2 }

interface LiveProps extends Required<Pick<CrystalLogoProps, 'turning' | 'hidden'>> {
  ground: Ground
  isSmall: boolean
  shineOn: string | null
  onMoving: (isMoving: boolean) => void
  /** This device cannot draw it, or not fast enough. */
  onFail: () => void
}

/** The small one is decoration, and what draws it is larger than the page around it: it comes after the page has its data. */
const LATER_MS = 3000
let isDrawerHere = false

function afterThePage(run: () => void, signal: AbortSignal) {
  if (isDrawerHere) return run()
  const wait = () => {
    const timer = setTimeout(run, LATER_MS)
    signal.addEventListener('abort', () => clearTimeout(timer))
  }
  if (document.readyState === 'complete') wait()
  else window.addEventListener('load', wait, { once: true, signal })
}

function Live({ isSmall, ground, turning, hidden, shineOn, onMoving, onFail }: LiveProps) {
  const host = useRef<HTMLElement>(null)
  const scene = useRef<CrystalScene>(null)
  const first = useRef(ground)
  /** For the moment when the scene has loaded, and later for whether it can be seen. */
  const now = useRef({ turning, hidden, onFail, seen: () => {} })

  useEffect(() => {
    const button = host.current
    if (!button) return
    let hasTaken = false
    const off = new AbortController(), { signal } = off
    let crystal: CrystalScene | null = null
    const stop = () => {
      if (signal.aborted) return
      off.abort()
      crystal?.dispose()
      crystal = scene.current = null
      button.replaceChildren()
      onMoving(false)
      if (hasTaken) taken--
    }

    const fail = () => {
      if (signal.aborted) return
      stop()
      now.current.onFail()
    }

    let isOnScreen = false
    const load = () => import('./CrystalScene').then(({ CrystalScene }) => {
      isDrawerHere = true
      if (signal.aborted) return
      // Its own canvas each time: one that has lost its context never gets another.
      const canvas = button.appendChild(document.createElement('canvas'))
      const made = new CrystalScene(canvas, first.current, isSmall, {
        ready: () => {
          onMoving(true)
          made.shine()
        },
        fail,
      })
      crystal = scene.current = made
      made.setSize(canvas.clientWidth)

      const sized = new ResizeObserver(() => made.setSize(canvas.clientWidth))
      const seen = () => made.setSeen(isOnScreen && !document.hidden && !now.current.hidden)
      now.current.seen = seen
      made.setTurning(now.current.turning)
      seen()
      sized.observe(canvas)
      signal.addEventListener('abort', () => sized.disconnect())
      document.addEventListener('visibilitychange', seen, { signal })
      document.addEventListener('input', () => made.hold(), { passive: true, signal })

      let isOver = false
      const move = (event: PointerEvent) => {
        const box = canvas.getBoundingClientRect(), half = box.width / 2
        const x = (event.clientX - box.left - half) / half, y = (event.clientY - box.top - half) / half
        const isMouse = event.pointerType !== 'touch', away = Math.hypot(x, y), part = isSmall ? 0.25 : 1
        made.point(x * part, y * part, away < NOTICE[isSmall ? 'small' : 'large'] && (isMouse || event.buttons > 0))
        if (isMouse && away < 0.92 && !isOver) made.shine()
        isOver = away < 0.92
      }
      window.addEventListener('pointermove', move, { passive: true, signal })
      document.documentElement.addEventListener('pointerleave', () => made.point(0, 0, false), { signal })
      if (isSmall) {
        button.closest('a, button')?.addEventListener('click', () => made.spin(), { signal })
        return
      }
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
    }).catch(fail)
    const watched = new IntersectionObserver(([entry]) => {
      isOnScreen = entry.isIntersecting
      if (isOnScreen && !hasTaken && taken < MOST) {
        hasTaken = true
        taken++
        if (isSmall) afterThePage(() => void load(), signal)
        else void load()
      }
      now.current.seen()
    })
    watched.observe(button)
    signal.addEventListener('abort', () => watched.disconnect())
    return stop
  }, [isSmall, onMoving])

  useEffect(() => scene.current?.setGround(ground), [ground])
  useEffect(() => {
    now.current.turning = turning
    scene.current?.setTurning(turning)
  }, [turning])
  useEffect(() => {
    now.current.hidden = hidden
    now.current.seen()
  }, [hidden])
  useEffect(() => {
    if (shineOn !== null) scene.current?.shine()
  }, [shineOn])

  if (isSmall) return <span ref={host} className="crystal-live" aria-hidden="true" />
  return <button ref={host as RefObject<HTMLButtonElement>} type="button" className="crystal-live" aria-label="Spin the AnnotateANU logo" />
}
