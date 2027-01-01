import { useRef, type RefObject } from 'react'
import { useTileDrag } from '@/hooks/useTileDrag'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem } from '../types'
import { indexAt, type Grid } from '../utils/gallery'
import { isChosen, type Selection } from '../utils/selection'
import { useSelectionActions } from './useSelectionActions'

interface DragSelectOptions {
  /** The box that scrolls. */
  view: RefObject<HTMLElement | null>
  /** The box in it that holds all rows, however far it is scrolled. */
  content: RefObject<HTMLElement | null>
  items: readonly FileItem[]
  grid: Grid
  /** Where the first row begins in the content. */
  top: number
  onOpen: (index: number) => void
}

/** Selecting files by drag, click and range. See `useTileDrag` for what the pointer does. */
export function useDragSelect({ view, content, items, grid, top, onOpen }: DragSelectOptions) {
  const actions = useSelectionActions()
  /** The path of the image that was chosen last, where a range begins. Places in the list change when something is deleted or uploaded. */
  const anchor = useRef<string | null>(null)
  /** Where a range up to this image begins: at the image itself when nothing is chosen, or the last one is gone. */
  const rangeStart = (index: number) => {
    const last = useFileSelectionStore.getState().selection.size > 0 ? items.findIndex(({ path }) => path === anchor.current) : -1
    return last >= 0 ? last : index
  }

  /** From the image chosen last up to this one, or only this one when there is none. */
  const selectUpTo = (index: number) => {
    const from = rangeStart(index)
    actions.choose(items.slice(Math.min(from, index), Math.max(from, index) + 1))
    anchor.current = items[from].path
  }

  const toggle = (index: number) => {
    actions.toggle(items[index])
    anchor.current = items[index].path
  }

  const handlers = useTileDrag<Selection>({
    view,
    indexAt: (x, y) => {
      const element = view.current!
      const box = element.getBoundingClientRect()
      const inner = content.current!.getBoundingClientRect()
      // Outside of the gallery the image at the nearest edge counts.
      const inside = Math.min(Math.max(y, box.top), box.bottom - 1) - inner.top - top
      return indexAt(x, inside, items.length, grid, (row) =>
        [...element.querySelectorAll(`[data-row="${row}"] [data-index]`)].map((tile) => tile.getBoundingClientRect().left)
      )
    },
    rangeStart,
    idAt: (index) => items[index]?.path,
    indexOf: (wanted) => items.findIndex(({ path }) => path === wanted),
    isSelected: (index) => isChosen(useFileSelectionStore.getState().selection, items[index].path),
    snapshot: () => useFileSelectionStore.getState().selection,
    restore: (before) => useFileSelectionStore.getState().setSelection(before),
    dragOver: (before, from, to, isChoosing) => actions.dragOver(before, items, from, to, isChoosing),
    onEnd: (from) => {
      if (from !== null) anchor.current = items[from]?.path ?? null
    },
    toggle,
    onOpen,
  })

  return { ...handlers, toggle, selectUpTo }
}
