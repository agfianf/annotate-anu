import { type Box, farAway, inFront, inRows, isBehind, type Place } from './field'
import { PHOTOS, SHEET } from './photos'
import { OPENS, type Stage, type StageEvents } from './stage'

/** The same photos in the same places as plain elements, for browsers without WebGL. Without depth and outlines. */
export class FlatStage implements Stage {
  private events: StageEvents
  private cards: HTMLElement[]
  private boxes: Parameters<Stage['setBoxes']> | null = null
  private answer: number[] | null = null
  private at = { rows: 0, open: 0 }

  constructor(parent: HTMLElement, events: StageEvents) {
    this.events = events
    this.cards = PHOTOS.map(({ left, top, width, height }) => {
      const card = document.createElement('div')
      card.className = 'lp-flat'
      card.style.cssText = `width:${width}px;height:${height}px;background:url(${SHEET.src}) -${left}px -${top}px`
      parent.append(card)
      return card
    })
    events.onReady()
  }

  private draw() {
    if (!this.boxes) return
    const [size, words, rows, board] = this.boxes
    const ratios = PHOTOS.map(photo => photo.width / photo.height)
    const isGrid = this.at.rows > 0.5
    const isOpen = this.at.open > 0.5
    const front = inFront(size, words, (this.answer ?? []).map(photo => ratios[photo]))
    const far = farAway(size, words, ratios)
    const places = inRows(rows, ratios, this.answer?.length ? this.answer : null)
    this.cards.forEach((card, photo) => {
      const turn = this.answer?.indexOf(photo) ?? -1
      const ahead = turn >= 0 ? front[turn] : null
      let place: Place = isGrid ? places[photo] : ahead ?? far[photo]
      let show = isGrid ? (turn >= 0 || !this.answer ? 1 : 0.2) : ahead ? 1 : isBehind(place, front) ? 0 : 0.35
      if (isOpen) {
        show = photo === OPENS ? 1 : 0
        if (photo === OPENS) place = { ...place, x: board.left + board.width / 2, y: board.top + board.height / 2, width: board.width }
      }
      const scale = place.width / PHOTOS[photo].width
      card.style.opacity = String(show)
      card.style.borderRadius = `${2 / scale}px`
      card.style.zIndex = ahead || photo === OPENS ? '1' : '0'
      card.style.transform = `translate(${place.x}px, ${place.y}px) translate(-50%, -50%) rotate(${-place.turn}rad) scale(${scale})`
    })
    this.events.onFrame(isGrid ? 1 : 0, isOpen ? 1 : 0, null)
  }

  setBoxes(...boxes: [{ width: number; height: number }, Box, Box, Box]) {
    this.boxes = boxes
    this.draw()
  }
  setAnswer(photos: number[] | null) {
    this.answer = photos
    this.draw()
  }
  setProgress(rows: number, open: number) {
    const changed = rows > 0.5 !== this.at.rows > 0.5 || open > 0.5 !== this.at.open > 0.5
    this.at = { rows, open }
    if (changed) this.draw()
  }
  setPointer() {}
  setRunning() {}
  setPlaying() {}
  dispose() { this.cards.forEach(card => card.remove()) }
}
