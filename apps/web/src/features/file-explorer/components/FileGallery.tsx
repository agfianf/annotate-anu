import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { flushSync } from 'react-dom'
import { prefetchImage } from '@/hooks/useAuthenticatedImage'
import { shareApi } from '../api/share'
import { rangeWith } from '../hooks/rangeWith'
import { useDragSelect } from '../hooks/useDragSelect'
import { useSelectionActions } from '../hooks/useSelectionActions'
import type { FileItem } from '../types'
import { GAP, gridFor, moveBy, rowCount } from '../utils/gallery'
import { FileTile } from './FileTile'
import { FileViewer } from './FileViewer'

const PADDING = 12
/** Room for the bar with what can be done with the selection. */
const BAR = 72

/** Width / height of the thumbnails seen so far. */
const shapes = new Map<string, number>()

interface GalleryRowProps {
  items: readonly FileItem[]
  row: number
  columns: number
  count: number
  top: number
  height: number
  /** The image in this row that Tab reaches, or -1. */
  tabStop: number
}

/** The images of a row share its width by their shapes, once all of them are known, so that a row settles once and not with every thumbnail. */
const GalleryRow = memo(function GalleryRow({ items, row, columns, count, top, height, tabStop }: GalleryRowProps) {
  const [, settle] = useReducer((times: number) => times + 1, 0)
  const isSettled = items.every(({ path }) => shapes.has(path))
  const weights = items.map(({ path }) => (isSettled ? Math.min(Math.max(shapes.get(path)!, 0.65), 2) : 1))
  const missing = columns - items.length
  const onShape = (path: string, shape: number) => {
    if (shapes.get(path) === shape) return
    shapes.set(path, shape)
    if (items.every((item) => shapes.has(item.path))) settle()
  }
  const latest = useRef(onShape)
  useLayoutEffect(() => {
    latest.current = onShape
  })
  const reportShape = useCallback((path: string, shape: number) => latest.current(path, shape), [])

  return (
    <div role="presentation" data-row={row} className="absolute inset-x-3 top-0 flex" style={{ height, gap: GAP, transform: `translateY(${top}px)` }}>
      {items.map((item, column) => {
        const index = row * columns + column
        return <FileTile key={column} item={item} index={index} count={count} isTabStop={index === tabStop} weight={weights[column]} onShape={reportShape} />
      })}
      {missing > 0 && <span style={{ flex: `${(weights.reduce((sum, weight) => sum + weight, 0) / items.length) * missing} 1 ${(missing - 1) * GAP}px` }} />}
    </div>
  )
})

interface FileGalleryProps {
  /** Only the images of the folder. */
  items: readonly FileItem[]
  /** Name of the folder, for screen readers. */
  label: string
  hasBar: boolean
  onDelete: (paths: string[]) => void
}

/** The images of a folder. Only the rows near the window are drawn. */
export function FileGallery({ items, label, hasBar, onDelete }: FileGalleryProps) {
  const view = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState(0)
  const [opened, setOpened] = useState<number | null>(null)
  const { choose, toggle } = useSelectionActions()
  if (opened !== null && items.length === 0) setOpened(null)

  useLayoutEffect(() => {
    const element = view.current!
    const measure = () => setWidth(element.clientWidth - 2 * PADDING)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const count = items.length
  const tabStop = Math.min(active, count - 1)
  const grid = useMemo(() => gridFor(width), [width])
  const { columns, rowHeight } = grid
  const rows = useMemo(() => Array.from({ length: rowCount(count, columns) }, (_, row) => items.slice(row * columns, (row + 1) * columns)), [items, count, columns])

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const virtualizer = useVirtualizer({
    count: width > 0 ? rows.length : 0,
    getScrollElement: () => view.current,
    estimateSize: () => rowHeight,
    overscan: 2,
    paddingStart: PADDING,
    paddingEnd: hasBar ? BAR : PADDING - GAP,
    scrollPaddingStart: PADDING,
    scrollPaddingEnd: hasBar ? BAR : PADDING,
    rangeExtractor: rangeWith(Math.floor(tabStop / columns)),
    useFlushSync: false,
  })
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, rowHeight])

  // Prefetch the next two rows of thumbnails at low priority so scrolling through large folders stays instant.
  const virtualRows = virtualizer.getVirtualItems()
  const lastRow = virtualRows.length > 0 ? virtualRows[virtualRows.length - 1].index : -1
  useEffect(() => {
    if (lastRow < 0 || rows.length === 0) return
    const tier = window.devicePixelRatio > 1 ? '3x' : '2x'
    let queued = 0
    for (let r = lastRow + 1; r <= Math.min(lastRow + 2, rows.length - 1); r++) {
      for (const item of rows[r]) {
        if (queued >= 16) return
        prefetchImage(shareApi.thumbnailUrl(item, tier))
        queued++
      }
    }
  }, [lastRow, rows])

  const focus = (index: number) => {
    flushSync(() => setActive(index))
    virtualizer.scrollToIndex(Math.floor(index / columns))
    view.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus({ preventScroll: true })
  }

  const { onPointerDown, onClick, toggle: toggleAt, selectUpTo } = useDragSelect({ view, content, items, grid, top: PADDING, onOpen: setOpened })

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || !(event.target instanceof HTMLElement) || !event.target.dataset.index) return
    const next = moveBy(event.key, tabStop, count, columns, Math.max(1, Math.floor(view.current!.clientHeight / rowHeight)))
    if (next !== null) focus(next)
    else if (event.key === ' ' && event.shiftKey) selectUpTo(tabStop)
    else if (event.key === ' ') toggleAt(tabStop)
    else if (event.key === 'Enter') setOpened(tabStop)
    else if (event.key === 'a' && (event.ctrlKey || event.metaKey)) choose(items)
    else return
    event.preventDefault()
  }

  const close = (index: number) => {
    // The viewer gives the focus back to where it was; from there it goes on to the image that was looked at last.
    flushSync(() => setOpened(null))
    focus(index)
  }

  return (
    <>
      <div
        ref={view}
        role="listbox"
        aria-multiselectable="true"
        aria-label={label}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onFocus={({ target }) => {
          if (target.dataset.index) setActive(Number(target.dataset.index))
        }}
        className="group/gallery absolute inset-0 select-none overflow-y-auto"
      >
        <div ref={content} role="presentation" className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map(({ index: row, start }) => (
            <GalleryRow
              key={row}
              items={rows[row]}
              row={row}
              columns={columns}
              count={count}
              top={start}
              height={rowHeight - GAP}
              tabStop={Math.floor(tabStop / columns) === row ? tabStop : -1}
            />
          ))}
        </div>
      </div>
      {opened !== null && count > 0 && (
        <FileViewer items={items} index={Math.min(opened, count - 1)} onMove={setOpened} onClose={close} onToggle={toggle} onDelete={onDelete} />
      )}
    </>
  )
}
