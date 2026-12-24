import { Link } from '@tanstack/react-router'
import { type FocusEvent, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from '../../hooks/useReducedMotion'
import { useTheme } from '../../hooks/useTheme'
import { CrystalLogo } from '../crystal/CrystalLogo'
import { type Box, clamp, smooth } from './scene/field'
import { PHOTOS } from './scene/photos'
import { byLight, search, WORDS } from './scene/search'
import type { Stage, StageEvents } from './scene/stage'
import { useTyping } from './useTyping'

const Board = lazy(() => import('./canvas/Board'))
const BINS = byLight(PHOTOS)
const TALLEST = Math.max(...BINS.map(bin => bin.photos.length))

/** Where the parts are, in windows scrolled: the photos settle, stay, and one of them opens. The section is as long as this plus a stay at the end. */
const SETTLE = [0.08, 0.95] as const
const OPEN = [1.75, 2.5] as const
/** Where each part is best seen, for whoever gets there with the keyboard. */
const PARTS = [0, 1.25, 2.75]

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/**
 * The top of the landing page, in one take: photos float around a prompt, settle into the grid as the page scrolls, and
 * one of them opens in a canvas that works. The 3D is a separate download, so the words are there first.
 */
function Story() {
  const still = useReducedMotion()
  const dark = useTheme().theme === 'dark'
  const section = useRef<HTMLElement>(null)
  const window_ = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const panels = useRef<Array<HTMLDivElement | null>>([])
  const sign = useRef<HTMLSpanElement>(null)
  const stage = useRef<Stage | null>(null)

  const [ready, setReady] = useState(false)
  const [flat, setFlat] = useState(false)
  const [part, setPart] = useState(0)
  const [pointed, setPointed] = useState<number | null>(null)
  const [playing, setPlaying] = useState(true)
  /** What the visitor typed. Until then the page types by itself. */
  const [typed, setTyped] = useState<string | null>(null)
  const [bin, setBin] = useState<number | null>(null)
  const typing = useTyping(WORDS, ready && playing && !still && typed === null && part === 0)

  const text = typed ?? typing.text
  const asked = typed ?? typing.asked
  const answer = useMemo(() => {
    if (bin === null) return asked === null ? null : search(PHOTOS, asked)
    const { photos } = BINS[bin]
    return { photos, says: `${photos.length} photo${photos.length === 1 ? '' : 's'}` }
  }, [asked, bin])
  const latest = useRef(answer)
  /** For a stage that is made while the page is paused. */
  const plays = useRef(true)

  useEffect(() => {
    latest.current = answer
    stage.current?.setAnswer(answer?.photos ?? null)
  }, [answer])

  useEffect(() => {
    let gone = false
    let stop = () => {}
    const element = window_.current!

    const show = (at: number, open: number) => {
      // What fades out has left before the photos cross its place.
      const shown = [1 - smooth(0, 0.32, at), smooth(0.62, 0.98, at) * (1 - smooth(0, 0.3, open)), smooth(0.6, 0.95, open)]
      panels.current.forEach((panel, i) => {
        if (!panel) return
        panel.style.opacity = shown[i].toFixed(3)
        panel.style.setProperty('--away', still ? '0' : (1 - shown[i]).toFixed(3))
        panel.dataset.on = String(shown[i] > 0.5)
      })
      element.style.setProperty('--open', smooth(0.94, 1, open).toFixed(3))
      setPart(open > 0.97 ? 2 : at > 0.5 ? 1 : 0)
    }
    const events: StageEvents = {
      onReady: () => setReady(true),
      onPoint: setPointed,
      onFrame: (at, open, spot) => {
        show(at, open)
        if (spot && sign.current) sign.current.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -100%)`
      },
    }

    const run = (current: Stage) => {
      stage.current = current
      current.setAnswer(latest.current?.photos ?? null)
      current.setPlaying(plays.current)
      const measure = () => {
        const { left, top, width, height } = element.getBoundingClientRect()
        const within = (inner: HTMLElement): Box => {
          const box = inner.getBoundingClientRect()
          return { left: box.left - left, top: box.top - top, width: box.width, height: box.height }
        }
        current.setBoxes({ width, height }, within(words.current!), within(rows.current!), within(board.current!))
      }
      const onScroll = () => {
        const passed = -section.current!.getBoundingClientRect().top / element.offsetHeight
        current.setProgress(clamp((passed - SETTLE[0]) / (SETTLE[1] - SETTLE[0])), clamp((passed - OPEN[0]) / (OPEN[1] - OPEN[0])))
      }
      let leaving: ReturnType<typeof setTimeout> | undefined
      const onMove = (event: PointerEvent) => {
        clearTimeout(leaving)
        // On words and buttons nothing behind them is pointed at.
        const free = !(event.target as Element).closest('a, button, input, h1, h2, p, .lp-board')
        const { left, top } = element.getBoundingClientRect()
        current.setPointer(event.clientX - left, event.clientY - top, free)
      }
      // A finger is gone as soon as it has tapped; leave time to look at the photo.
      const onLeave = (event: PointerEvent) => {
        clearTimeout(leaving)
        leaving = setTimeout(() => current.setPointer(0, 0, false), event.pointerType === 'touch' ? 2500 : 0)
      }
      const sizes = new ResizeObserver(measure)
      const onScreen = new IntersectionObserver(([entry]) => current.setRunning(entry.isIntersecting))
      onScroll()
      for (const part of [element, words.current!, rows.current!, board.current!]) sizes.observe(part)
      onScreen.observe(element)
      window.addEventListener('scroll', onScroll, { passive: true })
      element.addEventListener('pointermove', onMove, { passive: true })
      element.addEventListener('pointerdown', onMove, { passive: true })
      element.addEventListener('pointerleave', onLeave)
      stop = () => {
        clearTimeout(leaving)
        sizes.disconnect()
        onScreen.disconnect()
        window.removeEventListener('scroll', onScroll)
        element.removeEventListener('pointermove', onMove)
        element.removeEventListener('pointerdown', onMove)
        element.removeEventListener('pointerleave', onLeave)
        current.dispose()
        stage.current = null
      }
    }

    const light = window.matchMedia('(pointer: coarse), (max-width: 860px)').matches
    const fallBack = async () => {
      const { FlatStage } = await import('./scene/FlatStage')
      if (gone) return
      setFlat(true)
      run(new FlatStage(element, events))
    }
    void import('./scene/PhotoStage').then(({ PhotoStage }) => {
      if (gone) return
      let current: Stage
      try {
        current = new PhotoStage(canvas.current!, events, { still, light, dark })
      } catch {
        // No WebGL, or none left to give.
        return fallBack()
      }
      run(current)
    }).catch(fallBack)

    return () => {
      gone = true
      stop()
      // The next stage starts on an empty canvas.
      setReady(false)
      setPointed(null)
    }
  }, [still, dark])

  const toggle = () => {
    plays.current = !playing
    stage.current?.setPlaying(!playing)
    setPlaying(!playing)
  }
  const ask = (next: string) => {
    setBin(null)
    setTyped(next)
  }
  /** The parts are on top of each other, so a part that gets the focus is scrolled to. */
  const onFocus = (own: number) => (event: FocusEvent) => {
    if (own === part || !event.target.matches(':focus-visible')) return
    window.scrollTo({ top: section.current!.offsetTop + PARTS[own] * window_.current!.offsetHeight, behavior: still ? 'auto' : 'smooth' })
  }

  const prompt = (where: string) => (
    <form className="lp-prompt" role="search" onSubmit={event => event.preventDefault()}>
      <label htmlFor={where}>Find every</label>
      <input
        id={where} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search" maxLength={24}
        value={bin === null ? text : ''} placeholder={bin === null ? 'vehicle, animal, cell' : 'filtered by brightness'}
        // Whoever wants to type gets an empty field. Left empty, the page goes on by itself.
        onFocus={() => typed === null && ask('')}
        onBlur={() => typed === '' && setTyped(null)}
        onChange={event => ask(event.target.value)}
      />
      <output data-shown={!!answer} aria-live={typed === null ? 'off' : 'polite'}>{answer?.says ?? '…'}</output>
    </form>
  )

  return (
    <section className="lp-story" ref={section} aria-label="What AnnotateANU does">
      <div className="lp-window" ref={window_} data-pointed={pointed !== null}>
        {/* A new canvas for every stage: one that has lost its context never gets another. */}
        {!flat && <canvas key={`${still}-${dark}`} className="lp-canvas" ref={canvas} data-ready={ready} aria-hidden="true" />}

        <div className="lp-panel lp-opening" ref={panel => { panels.current[0] = panel }} data-on="true" onFocus={onFocus(0)}>
          <div className="lp-words" ref={words}>
            {/* The model in the middle of the photos. When it has found something, light goes through it. */}
            <CrystalLogo size={192} live turning={playing} hidden={part !== 0} shineOn={answer && asked} />
            <h1>Auto-annotate with <span>any vision model</span></h1>
            {prompt('find-opening')}
            <p>AI labels the first pass. You finish it.</p>
            <Link to="/annotation" className="lp-button lp-button-main">Start annotating</Link>
          </div>
        </div>

        <div className="lp-panel" ref={panel => { panels.current[1] = panel }} data-on="false" onFocus={onFocus(1)}>
          <div className="lp-wrap lp-explore">
            <div className="lp-side">
              <h2 className="lp-title">See every image. Keep what counts.</h2>
              <p>Filter by what is in them, by tag or by quality. What doesn’t fit drops back.</p>
              {prompt('find-grid')}
              <div className="lp-chips" role="group" aria-label="Try a word">
                {WORDS.map(word => <button key={word} type="button" aria-pressed={bin === null && asked === word} onClick={() => ask(word)}>{capital(word)}</button>)}
              </div>
              <div className="lp-histogram" role="group" aria-label="Filter by brightness">
                <span>Brightness</span>
                <div>
                  {BINS.map((one, i) => {
                    const fits = bin === null ? one.photos.filter(photo => answer?.photos.includes(photo)).length : bin === i ? one.photos.length : 0
                    return (
                      <button
                        key={one.from} type="button" aria-pressed={bin === i} aria-label={`Step ${i + 1} of ${BINS.length}, ${one.photos.length} photos`}
                        onClick={() => setBin(bin === i ? null : i)}
                      >
                        <i style={{ height: `${(one.photos.length / TALLEST) * 100}%` }}><b style={{ transform: `scaleY(${fits / Math.max(1, one.photos.length)})` }} /></i>
                      </button>
                    )
                  })}
                </div>
                <small><span>Dark</span><span>Bright</span></small>
              </div>
            </div>
            <div className="lp-rows" ref={rows} aria-hidden="true" />
          </div>
        </div>

        <div className="lp-panel" ref={panel => { panels.current[2] = panel }} data-on="false" onFocus={onFocus(2)}>
          <div className="lp-wrap lp-finish">
            <div className="lp-side">
              <h2 className="lp-title">Then finish it by hand.</h2>
              <p>Boxes, polygons and one-click masks, with a key for every tool. With 2,000 shapes on one image it still keeps up with your hand.</p>
            </div>
            <div className="lp-bench">
              <div className="lp-hole" ref={board} aria-hidden="true" />
              <Suspense fallback={null}><Board active={part === 2} still={still} /></Suspense>
            </div>
          </div>
        </div>

        <span className="lp-sign" ref={sign} data-shown={pointed !== null && part < 2} aria-hidden="true">
          {pointed !== null && `${PHOTOS[pointed].found} ${PHOTOS[pointed].word || PHOTOS[pointed].thing}${PHOTOS[pointed].found === 1 ? '' : 's'}`}
        </span>
        {!still && (
          <button type="button" className="lp-pause" data-on={part === 0} onClick={toggle} aria-label={playing ? 'Pause the motion' : 'Resume the motion'}>
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d={playing ? 'M3 2h3.500v12H3zM9.500 2H13v12H9.500z' : 'M4 1.800v12.400L14 8z'} />
            </svg>
          </button>
        )}
      </div>
    </section>
  )
}

export default Story
