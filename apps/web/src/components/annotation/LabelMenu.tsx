import { useEffect, useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Search } from '@/components/ui/icons'
import { usePopover } from '@/hooks/usePopover'
import { plural } from '@/lib/plural'
import type { Annotation, Label } from '@/types/annotations'

const WIDTH = 280
const HEIGHT = 360
/** With less room than this it opens upwards, where there is more. */
const LEAST = 160
/** From the edge of the window. */
const MARGIN = 8

function placed(anchor: HTMLElement, isBeside: boolean): CSSProperties {
  const { left, right, top, bottom } = anchor.getBoundingClientRect()
  const width = `min(${WIDTH}px, 100vw - ${2 * MARGIN}px)`
  const inside = (left: number) => Math.max(MARGIN, Math.min(left, innerWidth - WIDTH - MARGIN))
  if (isBeside) return { top: Math.max(MARGIN, Math.min(top, innerHeight - HEIGHT - MARGIN)), left: inside(right + 2 * MARGIN), width, maxHeight: HEIGHT }
  const below = innerHeight - bottom - 2 * MARGIN, above = top - 2 * MARGIN
  if (below < LEAST && above > below) return { bottom: innerHeight - top + MARGIN, left: inside(left), width, maxHeight: Math.min(HEIGHT, above) }
  return { top: bottom + MARGIN, left: inside(left), width, maxHeight: Math.max(LEAST, Math.min(HEIGHT, below)) }
}

interface LabelMenuProps {
  labels: Label[]
  selectedLabelId: string | null
  /** Those of the image on screen, which are counted. */
  annotations: Annotation[]
  anchor: HTMLElement
  /** Without the number keys, which only the annotation page has. */
  hasNoKeys?: boolean
  /** On the right of the button instead of below it. */
  isBeside?: boolean
  /** What the label is for, above the search. */
  title?: string
  onSelect: (labelId: string) => void
  onClose: () => void
}

/** All labels, with a search that has the focus all the time: the arrow keys go through what it found. */
export function LabelMenu({ labels, selectedLabelId, annotations, anchor, hasNoKeys, isBeside = false, title, onSelect, onClose }: LabelMenuProps) {
  const element = usePopover(onClose, anchor)
  const listId = useId()
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState(selectedLabelId)
  const [position] = useState(() => placed(anchor, isBeside))
  const counts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { labelId } of annotations) counts.set(labelId, (counts.get(labelId) ?? 0) + 1)
    return counts
  }, [annotations])

  const found = useMemo(() => {
    const words = search.trim().toLowerCase()
    return labels.flatMap((label, i) => label.name.toLowerCase().includes(words) ? [{ label, key: i < 9 ? i + 1 : undefined }] : [])
  }, [labels, search])
  const active = Math.max(0, found.findIndex(({ label }) => label.id === activeId))
  const optionId = (at: number) => `${listId}-${at}`

  useEffect(() => { document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }) }, [listId, active, found])

  // Its place no longer fits. The keyboard of a phone changes only the height.
  useEffect(() => {
    const width = innerWidth
    const onResize = () => { if (innerWidth !== width) onClose() }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [onClose])

  const choose = (labelId: string) => {
    onSelect(labelId)
    flushSync(onClose)
    // Closing gave the focus back to the button. The canvas and the shortcuts get the keys instead, as after every choice.
    anchor.blur()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // Back to the button first, so that the key goes on from there
    if (event.key === 'Tab') return flushSync(onClose)
    if (found.length === 0 || event.nativeEvent.isComposing) return
    // The numbers beside the names work here too, as long as nothing is searched for and no name begins with that number
    if (!hasNoKeys && search === '' && /^[1-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && found[+event.key - 1] && !labels.some(({ name }) => name.startsWith(event.key))) {
      event.preventDefault()
      event.stopPropagation()
      return choose(found[+event.key - 1].label.id)
    }
    const last = found.length - 1
    const to = { ArrowDown: active === last ? 0 : active + 1, ArrowUp: active === 0 ? last : active - 1, PageDown: Math.min(last, active + 8), PageUp: Math.max(0, active - 8) }[event.key]
    if (to !== undefined) setActiveId(found[to].label.id)
    else if (event.key === 'Enter') choose(found[active].label.id)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  return createPortal(
    <div ref={element} style={position} className="fixed z-[9999] flex flex-col overflow-hidden rounded-xs border border-rule bg-white text-sm shadow-xl">
      {title && <p className="type-column shrink-0 border-b border-rule bg-band px-3 py-2 text-gray-600">{title}</p>}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-rule px-3">
        <Search className="size-[15px] shrink-0 text-gray-500" />
        <input
          type="text" role="combobox" aria-label="Find a label" aria-expanded aria-autocomplete="list" aria-controls={listId} aria-activedescendant={found.length > 0 ? optionId(active) : undefined}
          placeholder="Find a label" autoComplete="off" spellCheck={false} value={search} onKeyDown={onKeyDown}
          onChange={event => {
            setSearch(event.target.value)
            // The first one found, and with an empty search the label in use again
            setActiveId(event.target.value.trim() ? null : selectedLabelId)
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-gray-900 outline-none placeholder:text-gray-500"
        />
      </div>
      <div id={listId} role="listbox" aria-label="Labels" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {found.map(({ label: { id, name, color }, key }, i) => {
          const count = counts.get(id) ?? 0
          return (
            <div
              key={id} id={optionId(i)} role="option" aria-selected={id === selectedLabelId} aria-label={count > 0 ? `${name}, ${plural(count, 'shape')} on this image` : name}
              onPointerMove={() => setActiveId(id)} onClick={() => choose(id)}
              className={`flex h-8 cursor-pointer select-none items-center gap-2.5 px-3 text-gray-900 ${i === active ? 'bg-brand-50' : ''}`}
            >
              <span className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />
              <span className={`min-w-0 flex-1 truncate ${id === selectedLabelId ? 'font-semibold' : ''}`} title={name}>{name}</span>
              {count > 0 && <span className="type-figure text-gray-600" title="Shapes on this image">{count}</span>}
              {hasNoKeys ? null : key ? <kbd className="grid size-5 shrink-0 place-items-center rounded-xs border border-rule type-figure text-gray-600">{key}</kbd> : <span className="w-5 shrink-0" />}
            </div>
          )
        })}
      </div>
      {found.length === 0 && <p role="status" className="truncate px-3 pb-6 pt-4 text-center text-gray-600">No label with “{search.trim()}”</p>}
    </div>,
    document.body,
  )
}
