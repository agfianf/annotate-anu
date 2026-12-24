import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { fitLabels } from './fit-labels'

/** Up to this width the file name keeps its place beside the labels. The rest of a longer one is cut off when they need it. */
const ROOM_FOR_NAME = 200
/** For a message at the end of the bar, or a fifth of a bar that is narrow. */
const ROOM_FOR_MESSAGE = 200

const widthOf = (element: Element) => element.getBoundingClientRect().width

/**
 * Which labels have room in the bar above the image. Measured before anything is painted, also while the window is resized, so that nothing jumps.
 * @param inUse position of the label for new shapes
 * @returns the positions of the labels that become buttons and, when there are none, the width that one button for all of them may have
 */
export function useFittingLabels(count: number, inUse: number) {
  /** The bar itself, a grid of three: the number of the image with the labels, its name, a message. */
  const bar = useRef<HTMLDivElement>(null)
  const name = useRef<HTMLSpanElement>(null)
  /** Every button that could be in the bar, unseen: the labels, then the button to the others. */
  const ruler = useRef<HTMLDivElement>(null)
  const [{ shown, room }, setFit] = useState<{ shown: number[]; room?: number }>({ shown: [] })

  const measure = () => {
    if (!bar.current || !name.current || !ruler.current) return
    const [start, middle, end] = bar.current.children
    const between = parseFloat(getComputedStyle(bar.current).columnGap)
    const total = widthOf(bar.current)
    // A line stands between the number and the labels, with the same space on both sides
    const beside = widthOf(start.firstElementChild!) + 2 * between + 1
    // From its first button to its last one: the column itself gets narrower than they are while the labels take too much
    const steps = middle.lastElementChild!.getBoundingClientRect().right - middle.firstElementChild!.getBoundingClientRect().left - widthOf(name.current) + Math.min(name.current.scrollWidth, ROOM_FOR_NAME)
    const message = end.childElementCount > 0 ? Math.min(ROOM_FOR_MESSAGE, total / 5) : 0
    const widths = [...ruler.current.children].map(widthOf)
    const more = widths.pop()!
    const free = total - beside - steps - message - 2 * between
    const next = fitLabels(widths, inUse, free, parseFloat(getComputedStyle(ruler.current).columnGap), more)
    const limit = next.length === 0 ? Math.max(0, free) : undefined
    setFit(fit => fit.shown.join() === next.join() && fit.room === limit ? fit : { shown: next, room: limit })
  }

  useLayoutEffect(measure)

  const onResize = useEffectEvent(() => flushSync(measure))
  const hasLabels = count > 0
  useEffect(() => {
    if (!hasLabels) return
    const observer = new ResizeObserver(onResize)
    observer.observe(bar.current!)
    // It changes when the font arrives
    observer.observe(ruler.current!)
    return () => observer.disconnect()
  }, [hasLabels])

  return { bar, name, ruler, shown, room }
}
