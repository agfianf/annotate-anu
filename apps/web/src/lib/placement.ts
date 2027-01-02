export type Side = 'below' | 'above' | 'right' | 'left'

export interface PlaceOptions {
  /** Where it goes as long as there is room. */
  side?: Side
  /** Which edge it shares with its button, below or above it. */
  align?: 'start' | 'end'
  /** The highest it gets, in px. */
  most?: number
  /** How high it will be, where the content comes later. */
  wants?: number
}

interface Box { left: number; right: number; top: number; bottom: number }
interface Size { width: number; height: number }

export interface Place { side: Side; left: number; top?: number; bottom?: number; maxHeight: number }

/** From the edge of the window. */
const MARGIN = 8
/** From the button. */
const GAP = 4
/** Beside a button there are others above and below it, so it keeps clear of their column. */
const GAP_BESIDE = 8

const within = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most))

/** Where something that belongs to a button goes: at its side, inside the window, and never higher than the room there is. */
export function placeAt(anchor: Box, size: Size, window: Size, { side = 'below', align = 'start', most = 360, wants = size.height }: PlaceOptions = {}): Place {
  const height = Math.min(Math.max(size.height, wants), most)
  const lastLeft = window.width - size.width - MARGIN
  if (side === 'right' || side === 'left') {
    const right = anchor.right + GAP_BESIDE
    const left = anchor.left - GAP_BESIDE - size.width
    const isRight = side === 'right' ? right <= lastLeft || left < MARGIN : left < MARGIN && right <= lastLeft
    const top = within(anchor.top, MARGIN, Math.max(MARGIN, window.height - height - MARGIN))
    return { side: isRight ? 'right' : 'left', left: within(isRight ? right : left, MARGIN, Math.max(MARGIN, lastLeft)), top, maxHeight: Math.min(most, window.height - top - MARGIN) }
  }
  const below = window.height - anchor.bottom - GAP - MARGIN
  const above = anchor.top - GAP - MARGIN
  const isBelow = side === 'below' ? below >= height || below >= above : above < height && below > above
  const left = within(align === 'start' ? anchor.left : anchor.right - size.width, MARGIN, Math.max(MARGIN, lastLeft))
  return isBelow
    ? { side: 'below', left, top: anchor.bottom + GAP, maxHeight: Math.min(most, below) }
    // By its lower edge, so that it stays at the button while a search makes it shorter
    : { side: 'above', left, bottom: window.height - anchor.top + GAP, maxHeight: Math.min(most, above) }
}
