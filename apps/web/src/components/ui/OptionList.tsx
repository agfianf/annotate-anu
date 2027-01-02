import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CheckMark } from '@/components/ui/CheckMark'
import { Check, Search } from '@/components/ui/icons'
import { rowClass } from '@/components/ui/dropdown-class'
import { nextRow, rowStartingWith } from '@/lib/options'
import { cn } from '@/lib/utils'
import type { Option } from '@/lib/options'

interface OptionListProps {
  /** What is chosen here, for screen readers. */
  label: string
  options: readonly Option[]
  /** One value, or all of them where several can be chosen. Those rows have a box in front, and choosing one closes nothing. */
  chosen: string | null | readonly string[]
  onChoose: (value: string) => void
  onClose: () => void
  id?: string
  /** What the search looks for, such as “Find a label”. Without it there is no search, and a typed letter goes to the next name with it. */
  search?: string
  /** What the number keys choose, as long as nothing is searched for. */
  hasKeys?: boolean
  /** A strip above the list, where its button does not say what it is for. */
  title?: string
  /** Instead of the rows, while there are none: loading, or what went wrong. */
  state?: ReactNode
  /** When there is nothing to choose from at all. */
  empty?: string
  /** Below the list and always in sight. */
  footer?: ReactNode
}

/** The list inside every dropdown. The focus is on the search, or on the list itself, and the arrow keys go through the rows. */
export function OptionList({ label, options, chosen, onChoose, onClose, id, search, hasKeys, title, state, empty = 'Nothing to choose from', footer }: OptionListProps) {
  const ownId = useId()
  const listId = id ?? ownId
  const list = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  const isMany = Array.isArray(chosen)
  const isChosen = (value: string) => (isMany ? chosen.includes(value) : value === chosen)
  const first = isMany ? null : (chosen as string | null)
  const [activeValue, setActiveValue] = useState(first)
  /** A row reached with the keyboard has an outline, because the grey behind it is hard to see. */
  const [isByKey, setIsByKey] = useState(false)
  const typed = useRef({ text: '', at: 0 })

  const words = text.trim().toLowerCase()
  const hasRows = !state
  const found = useMemo(() => (!hasRows ? [] : words ? options.filter(({ name, note, isAlways }) => isAlways || [name, note].some((part) => part?.toLowerCase().includes(words))) : options), [hasRows, options, words])
  const usable = (at: number) => !found[at].isDisabled
  const at = found.findIndex(({ value, isDisabled }) => value === activeValue && !isDisabled)
  const active = at >= 0 ? at : found.findIndex(({ isDisabled }) => !isDisabled)
  const rowId = (row: number) => `${listId}-${row}`

  // Inside the list only: `scrollIntoView` would also move the page
  useLayoutEffect(() => {
    const row = document.getElementById(`${listId}-${active}`)
    const box = list.current
    if (!row || !box) return
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop - 4
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight + 4
  }, [listId, active, found])

  const choose = (row: number) => {
    const option = found[row]
    if (option && !option.isDisabled) onChoose(option.value)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.key === 'Escape') return
    // Nothing that is typed here is for the page behind it
    event.stopPropagation()
    if (event.key === 'Tab') {
      if (footer) return
      event.preventDefault()
      return onClose()
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const isSingle = event.key.length === 1
    /** A space that follows a letter belongs to a name of two words. */
    const isInName = typed.current.text !== '' && event.timeStamp - typed.current.at < 700
    if (hasKeys && !words && /^[1-9]$/.test(event.key)) {
      // Unless a name has that number in it, and it may be what is searched for
      const row = found.findIndex(({ shortcut }) => shortcut === event.key)
      if (row >= 0 && !options.some(({ name }) => name.includes(event.key))) {
        event.preventDefault()
        return choose(row)
      }
    }
    if (event.key === 'Enter' || (event.key === ' ' && !search && !isInName)) {
      event.preventDefault()
      return choose(active)
    }
    let next = nextRow(event.key, active, found.length, usable, !search)
    if (next === undefined && isSingle && !search) {
      typed.current = { text: (isInName ? typed.current.text : '') + event.key.toLowerCase(), at: event.timeStamp }
      next = rowStartingWith(found.map(({ name }) => name), typed.current.text, active, usable)
    }
    if (next === undefined) return
    event.preventDefault()
    setIsByKey(true)
    setActiveValue(found[next].value)
  }

  const reach = { 'aria-controls': listId, 'aria-activedescendant': active >= 0 ? rowId(active) : undefined }
  return (
    <>
      {title && <p className="type-column shrink-0 border-b border-rule bg-band px-3 py-2 text-gray-600">{title}</p>}
      {search && (
        <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-rule px-3">
          <Search className="size-4 shrink-0 text-gray-500" />
          <input
            data-start type="text" role="combobox" aria-label={search} aria-expanded aria-autocomplete="list" {...reach} placeholder={search} autoComplete="off" spellCheck={false}
            value={text} onKeyDown={onKeyDown}
            onChange={(event) => {
              setText(event.target.value)
              // The first one found, and with an empty search what is chosen again
              setActiveValue(event.target.value.trim() ? null : first)
            }}
            className="h-full min-w-0 flex-1 bg-transparent text-gray-900 outline-none placeholder:text-gray-500"
          />
        </div>
      )}
      <div
        ref={list} id={listId} role="listbox" aria-label={label} aria-multiselectable={isMany || undefined} {...(!search && { 'data-start': '', tabIndex: -1, onKeyDown, 'aria-activedescendant': reach['aria-activedescendant'] })}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 outline-none"
      >
        {state}
        {found.map((option, row) => {
          const { value, name, detail, note, color, mark, shortcut, isDisabled, hasLine } = option
          const isOn = isChosen(value)
          const isActive = row === active
          return (
            <div
              key={value} id={rowId(row)} role="option" aria-selected={isOn} aria-disabled={isDisabled || undefined} data-value={value}
              onPointerMove={() => {
                if (isDisabled) return
                setIsByKey(false)
                setActiveValue(value)
              }}
              onClick={() => choose(row)}
              className={cn(
                rowClass,
                isDisabled && 'cursor-default! text-gray-500',
                isOn ? (isActive ? 'bg-brand-100' : 'bg-brand-50') : isActive && 'bg-band',
                isActive && isByKey && 'outline-2 -outline-offset-2 outline-brand-600',
                hasLine && 'mt-1 border-t border-rule font-medium text-brand-700'
              )}
            >
              {isMany && <CheckMark state={isOn ? 'on' : 'off'} />}
              {color !== undefined && <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />}
              {mark}
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={name}>{name}</span>
                {note && <span className="block truncate text-xs text-gray-600" title={note}>{note}</span>}
              </span>
              {detail && <span className={cn('shrink-0 text-xs text-gray-600', /^[\d.,]+$/.test(detail) && 'type-figure')}>{detail}</span>}
              {hasKeys && (shortcut ? <kbd className="type-figure grid size-5 shrink-0 place-items-center rounded-xs border border-rule text-gray-600">{shortcut}</kbd> : <span className="w-5 shrink-0" />)}
              {!isMany && (isOn ? <Check className="text-brand-600" /> : <span className="w-4 shrink-0" />)}
            </div>
          )
        })}
      </div>
      {hasRows && !found.some(({ isAlways }) => !isAlways) && (
        <p role="status" className={cn('shrink-0 truncate px-3 pb-5 text-center text-gray-600', found.length > 0 ? 'pt-1' : 'pt-3')}>{words ? `Nothing with “${text.trim()}”` : empty}</p>
      )}
      {footer && <div className="shrink-0 border-t border-rule">{footer}</div>}
    </>
  )
}
