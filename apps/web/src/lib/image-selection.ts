/** Which images of Explore are selected. Kept outside of React, so that a drag over hundreds of images draws only the tiles that change. */

export interface ImageSelectionState {
  /**
   * `loaded` holds the ids of images that the browser has. `matching` means every image that the filters select except `excluded`; the server looks those up when an action runs, so their ids never come here.
   */
  mode: 'loaded' | 'matching'
  selected: ReadonlySet<string>
  excluded: ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()
export const NOTHING_SELECTED: ImageSelectionState = { mode: 'loaded', selected: NONE, excluded: NONE }

export const isSelectedIn = ({ mode, selected, excluded }: ImageSelectionState, id: string): boolean => (mode === 'matching' ? !excluded.has(id) : selected.has(id))

/** Selects or deselects these images. With everything selected, an image that is deselected is left out. */
export function withImages(state: ImageSelectionState, ids: Iterable<string>, isChoosing: boolean): ImageSelectionState {
  const isMatching = state.mode === 'matching'
  const next = new Set(isMatching ? state.excluded : state.selected)
  for (const id of ids) {
    if (isChoosing !== isMatching) next.add(id)
    else next.delete(id)
  }
  return isMatching ? { ...state, excluded: next } : { ...state, selected: next }
}

export interface SelectionStore {
  /** As it is this moment, also in the middle of a drag. For the tiles and the count. */
  live: () => ImageSelectionState
  /** As it was after the last drag ended. For the page, which is too large to draw again with every move. */
  settled: () => ImageSelectionState
  set: (next: ImageSelectionState, isDragging?: boolean) => void
  settle: () => void
  /** Selects images that came in the middle of a drag, as if they had been selected before it. */
  join: (ids: Iterable<string>) => void
  /** Takes images out that left the list, also in the middle of a drag. */
  leave: (ids: Iterable<string>) => void
  subscribe: (listener: () => void) => () => void
}

export function createSelectionStore(): SelectionStore {
  let live = NOTHING_SELECTED
  let settled = NOTHING_SELECTED
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((listener) => listener())
  return {
    live: () => live,
    settled: () => settled,
    set: (next, isDragging = false) => {
      live = next
      if (!isDragging) settled = next
      tell()
    },
    settle: () => {
      if (settled === live) return
      settled = live
      tell()
    },
    join: (ids) => {
      const added = [...ids]
      settled = withImages(settled, added, true)
      live = withImages(live, added, true)
      tell()
    },
    leave: (ids) => {
      const gone = [...ids]
      if (live.mode === 'matching' || !gone.some((id) => settled.selected.has(id) || live.selected.has(id))) return
      const isDragging = live !== settled
      settled = withImages(settled, gone, false)
      live = isDragging ? withImages(live, gone, false) : settled
      tell()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
