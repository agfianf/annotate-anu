import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { between, boundsOf, keepIn, loosen, moveCorner, outline, type View, viewOf, wholeView, zoomBy } from './geometry'
import { SAMPLES } from './shapes'

interface Mark { id: number; points: number[]; sure: number | null }
type Tool = 'select' | 'box'
type Drag =
  | { kind: 'corner'; corner: number; before: Mark[] }
  | { kind: 'pan'; x: number; y: number; view: View; moved: boolean }
  | { kind: 'box'; x: number; y: number }

const ICONS = {
  select: 'M5 3l12 7-5.200 1.300L9.200 17z',
  box: 'M4 5h12v10H4z',
  undo: 'M7.500 4L4 7.500 7.500 11M4.500 7.500H12a4 4 0 010 8H8',
  remove: 'M4 6h12M8 6V4h4v2M6 6l.700 10h6.600L14 6',
  closer: 'M10 4.500v11M4.500 10h11',
  further: 'M4.500 10h11',
}
const Icon = ({ of }: { of: keyof typeof ICONS }) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={ICONS[of]} /></svg>
)

const start = (photo: number) => {
  const sample = SAMPLES[photo]
  const { points, loose } = loosen(sample.shapes[sample.fix].points, sample)
  return { loose, marks: sample.shapes.map((shape, i): Mark => ({ id: i, sure: shape.sure, points: i === sample.fix ? points : shape.points })) }
}

/**
 * A small canvas that works: pick a shape, drag its corners, draw a box, undo. It is made for this page alone, with
 * recorded outlines; the real one is `components/canvas`.
 */
function Board({ active, still }: { active: boolean; still: boolean }) {
  const [photo, setPhoto] = useState(0)
  const sample = SAMPLES[photo]
  const [{ marks, loose }, setWork] = useState(() => start(0))
  const [past, setPast] = useState<Mark[][]>([])
  const [picked, setPicked] = useState<number | null>(sample.fix)
  const [over, setOver] = useState<number | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [draft, setDraft] = useState<number[] | null>(null)
  const [size, setSize] = useState({ width: 900, height: 600 })
  const ratio = size.width / size.height
  const [view, setView] = useState<View>(() => wholeView(sample, 1.5))
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const frame = useRef(0)
  const shown = useRef(view)
  const next = useRef(1000)
  useEffect(() => { shown.current = view }, [view])

  const setMarks = useCallback((marks: Mark[]) => setWork(work => ({ ...work, marks })), [])
  const change = useCallback((after: Mark[], before: Mark[]) => {
    setPast(past => [...past.slice(-40), before])
    setMarks(after)
  }, [setMarks])

  const flyTo = useCallback((to: View, seconds = 0.9) => {
    cancelAnimationFrame(frame.current)
    if (still) return setView(to)
    const from = shown.current
    const began = performance.now()
    const go = (now: number) => {
      const t = Math.min(1, (now - began) / 1000 / seconds)
      setView(between(from, to, 1 - (1 - t) ** 3))
      if (t < 1) frame.current = requestAnimationFrame(go)
    }
    frame.current = requestAnimationFrame(go)
  }, [still])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  useEffect(() => {
    const sizes = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width && height) setSize({ width, height })
    })
    sizes.observe(svg.current!)
    return () => sizes.disconnect()
  }, [])

  // The photo arrives as a whole; then the view goes to the shape that needs a hand.
  const target = useMemo(() => {
    const { points } = loosen(sample.shapes[sample.fix].points, sample)
    return viewOf(points, sample, ratio)
  }, [sample, ratio])
  useEffect(() => {
    // On the way back the photo flies away as a whole again.
    const wait = setTimeout(() => (active ? flyTo(target, 1.2) : flyTo(wholeView(sample, ratio), 0.3)), active && !still ? 420 : 0)
    return () => clearTimeout(wait)
  }, [active, sample, ratio, target, flyTo, still])

  const open = (next: number) => {
    cancelAnimationFrame(frame.current)
    setPhoto(next)
    setView(wholeView(SAMPLES[next], ratio))
    setWork(start(next))
    setPast([])
    setPicked(SAMPLES[next].fix)
    setTool('select')
  }
  const undo = () => {
    if (!past.length) return
    setMarks(past[past.length - 1])
    setPast(past.slice(0, -1))
  }
  const remove = () => {
    if (picked === null || !marks.some(mark => mark.id === picked)) return
    change(marks.filter(mark => mark.id !== picked), marks)
    setPicked(null)
  }

  const perPixel = view.width / size.width
  const original = sample.shapes[sample.fix].points
  const fixing = marks.find(mark => mark.id === sample.fix)
  const off = (corner: number) => Math.hypot(fixing!.points[corner * 2] - original[corner * 2], fixing!.points[corner * 2 + 1] - original[corner * 2 + 1])
  const near = Math.max(6, boundsOf(original).width * 0.035)
  const left = fixing ? loose.filter(corner => off(corner) > near).length : 0
  const chosen = marks.find(mark => mark.id === picked)

  const place = (event: { clientX: number; clientY: number }) => {
    const box = svg.current!.getBoundingClientRect()
    return { x: view.x + (event.clientX - box.left) * perPixel, y: view.y + (event.clientY - box.top) * perPixel }
  }
  const take = (event: PointerEvent, what: Drag) => {
    cancelAnimationFrame(frame.current)
    svg.current!.setPointerCapture(event.pointerId)
    drag.current = what
  }
  const onDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button) return
    // The keys work once the photo has been clicked. A point takes the focus itself.
    if ((event.target as Element).getAttribute('data-corner') === null) svg.current!.focus({ preventScroll: true })
    const { x, y } = place(event)
    const corner = (event.target as Element).getAttribute('data-corner')
    if (corner !== null) return take(event, { kind: 'corner', corner: Number(corner), before: marks })
    if (tool === 'box') return take(event, { kind: 'box', x, y })
    const mark = (event.target as Element).getAttribute('data-mark')
    if (mark !== null) return setPicked(Number(mark))
    if (event.pointerType === 'mouse') take(event, { kind: 'pan', x: event.clientX, y: event.clientY, view, moved: false })
    else setPicked(null)
  }
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const now = drag.current
    if (!now) return
    const { x, y } = place(event)
    if (now.kind === 'corner') {
      setMarks(marks.map(mark => (mark.id === picked ? { ...mark, points: moveCorner(mark.points, now.corner, x, y) } : mark)))
    } else if (now.kind === 'box') {
      setDraft([now.x, now.y, x, now.y, x, y, now.x, y])
    } else {
      now.moved ||= Math.hypot(event.clientX - now.x, event.clientY - now.y) > 3
      if (now.moved) setView(keepIn({ ...now.view, x: now.view.x - (event.clientX - now.x) * perPixel, y: now.view.y - (event.clientY - now.y) * perPixel }, sample, ratio))
    }
  }
  const onUp = () => {
    const now = drag.current
    drag.current = null
    if (!now) return
    if (now.kind === 'corner') {
      // A corner that is let go near its place on the edge goes there.
      const { corner } = now
      const snaps = picked === sample.fix && loose.includes(corner) && off(corner) < Math.max(near * 2.2, 16 * perPixel)
      change(snaps ? marks.map(mark => (mark.id === picked ? { ...mark, points: moveCorner(mark.points, corner, original[corner * 2], original[corner * 2 + 1]) } : mark)) : marks, now.before)
    } else if (now.kind === 'box') {
      setDraft(null)
      if (draft && boundsOf(draft).width > 8 * perPixel && boundsOf(draft).height > 8 * perPixel) {
        const id = next.current++
        change([...marks, { id, points: draft.map(Math.round), sure: null }], marks)
        setPicked(id)
        setTool('select')
      }
    } else if (!now.moved) setPicked(null)
  }
  const onLost = () => {
    const now = drag.current
    drag.current = null
    setDraft(null)
    if (now?.kind === 'corner') setMarks(now.before)
  }

  const onKey = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase()
    const corner = (event.target as Element).getAttribute('data-corner')
    const step = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]
    if (corner !== null && step && chosen) {
      const i = Number(corner)
      const far = (event.shiftKey ? 10 : 2) * perPixel
      change(marks.map(mark => (mark === chosen ? { ...mark, points: moveCorner(mark.points, i, mark.points[i * 2] + step[0] * far, mark.points[i * 2 + 1] + step[1] * far) } : mark)), marks)
    } else if ((event.metaKey || event.ctrlKey) && key === 'z') undo()
    else if (event.metaKey || event.ctrlKey || event.altKey) return
    else if (key === 'v') setTool('select')
    else if (key === 'r') setTool('box')
    else if (key === 'delete' || key === 'backspace') remove()
    else return
    event.preventDefault()
  }

  const hint = tool === 'box'
    ? `Drag a box around ${sample.label === 'Animal' ? 'an animal' : `a ${sample.label.toLowerCase()}`}.`
    : left ? (left === 1 ? 'One point is still off the edge. Drag it back.' : `${left} points are off the edge. Drag them back.`)
      : 'It fits. Try another photo, or draw a box of your own.'
  const named = chosen ?? marks.find(mark => mark.id === over)
  const sign = named && boundsOf(named.points)

  return (
    <div className="lp-board" onKeyDown={onKey}>
      <div className="lp-board-top">
        <div className="lp-board-photos" role="group" aria-label="Photo">
          {SAMPLES.map(({ name }, i) => <button key={name} type="button" aria-pressed={i === photo} onClick={() => open(i)}>{name}</button>)}
        </div>
        <span className="lp-board-count">{marks.length} {sample.label.toLowerCase()}{marks.length === 1 ? '' : 's'}</span>
      </div>
      <div className="lp-board-tools" role="toolbar" aria-label="Tools">
        <button type="button" aria-pressed={tool === 'select'} onClick={() => setTool('select')} aria-label="Select" title="Select (V)"><Icon of="select" /><kbd>V</kbd></button>
        <button type="button" aria-pressed={tool === 'box'} onClick={() => setTool('box')} aria-label="Rectangle" title="Rectangle (R)"><Icon of="box" /><kbd>R</kbd></button>
        <hr />
        <button type="button" onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo"><Icon of="undo" /></button>
        <button type="button" onClick={remove} disabled={!chosen} aria-label="Delete shape" title="Delete shape"><Icon of="remove" /></button>
        <div className="lp-board-zoom">
          <button type="button" onClick={() => flyTo(zoomBy(view, 1.7, sample, ratio), 0.35)} aria-label="Zoom in" title="Zoom in"><Icon of="closer" /></button>
          <button type="button" onClick={() => flyTo(zoomBy(view, 1 / 1.7, sample, ratio), 0.35)} aria-label="Zoom out" title="Zoom out"><Icon of="further" /></button>
        </div>
      </div>
      <div className="lp-board-view" data-tool={tool}>
        <svg
          ref={svg} tabIndex={-1} viewBox={`${view.x} ${view.y} ${view.width} ${view.width / ratio}`} preserveAspectRatio="none"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onLost}
          role="group" aria-label={`A photo with ${marks.length} outlines`}
        >
          <image href={sample.src} width={sample.width} height={sample.height} preserveAspectRatio="none" />
          {marks.map(mark => mark.id !== picked && (
            <path
              key={mark.id} data-mark={mark.id} className="lp-mark-shape" d={outline(mark.points)}
              onPointerEnter={() => setOver(mark.id)} onPointerLeave={() => setOver(null)}
            />
          ))}
          {chosen && (
            <g className="lp-picked" data-fits={chosen.id === sample.fix && !left}>
              <path data-mark={chosen.id} d={outline(chosen.points)} />
              {Array.from({ length: chosen.points.length / 2 }, (_, i) => i).map(i => {
                const isLoose = chosen.id === sample.fix && loose.includes(i) && off(i) > near
                const x = chosen.points[i * 2]
                const y = chosen.points[i * 2 + 1]
                return (
                  <g key={i} className="lp-corner" data-loose={isLoose}>
                    {isLoose && <circle className="lp-corner-ring" cx={x} cy={y} r={13 * perPixel} />}
                    <circle className="lp-corner-dot" cx={x} cy={y} r={(isLoose ? 6.5 : 4) * perPixel} />
                    <circle
                      className="lp-corner-grip" data-corner={i} cx={x} cy={y} r={(isLoose ? 22 : 9) * perPixel}
                      tabIndex={isLoose ? 0 : -1} role="button" aria-label={`Point ${i + 1}. Move it with the arrow keys.`}
                    />
                  </g>
                )
              })}
            </g>
          )}
          {draft && <path className="lp-draft" d={outline(draft)} />}
        </svg>
        {named && sign && (
          <span className="lp-tag" style={{ transform: `translate(${Math.max(6, (sign.left - view.x) / perPixel).toFixed(1)}px, ${Math.max(6, (sign.top - view.y) / perPixel - 34).toFixed(1)}px)` }}>
            {sample.label}{named.sure === null ? ', drawn by you' : ` ${Math.round(named.sure * 100)}%`}
          </span>
        )}
      </div>
      <p className="lp-board-hint" role="status" data-done={!left && tool === 'select'}>{hint}</p>
    </div>
  )
}

export default Board
