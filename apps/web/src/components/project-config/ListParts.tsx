/** What the lists of labels and of members have in common. */

import { useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PROJECT_ACTIONS_ID } from '@/components/projectActions'
import { ChevronDown, Search } from '@/components/ui/icons'
import { cn } from '@/lib/utils'
import { onRowArrow, PANEL_TITLE_ID } from './rows'

const subscribeToNothing = () => () => undefined
/** Puts something into the bar of the page. That bar can appear in the same moment, so the place is looked up again once both are there. */
export function HeaderPlace({ id, children }: { id: string; children: ReactNode }) {
  const place = useSyncExternalStore(subscribeToNothing, () => document.getElementById(id))
  return place && createPortal(children, place)
}

/** A button on the right of that bar. */
export const HeaderAction = ({ children }: { children: ReactNode }) => <HeaderPlace id={PROJECT_ACTIONS_ID}>{children}</HeaderPlace>

/** The box a list scrolls in; on a narrow window the page does. `chosen` follows the arrow keys once the key is up. */
export function ListFrame({ chosen, onChoose, children }: { chosen: string | undefined; onChoose: (id: string) => void; children: ReactNode }) {
  return (
    <div
      data-scroller
      className="@container min-w-0 flex-1 bg-white lg:overflow-y-auto"
      onKeyDown={onRowArrow}
      onKeyUp={(event) => {
        const { row } = (event.target as HTMLElement).dataset
        if (row && chosen && row !== chosen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) onChoose(row)
      }}
    >
      {children}
    </div>
  )
}

/** The line above a list. */
export const ListBar = ({ children, hint, hintTitle }: { children: ReactNode; hint: string; hintTitle?: string }) => (
  <div className="flex min-h-[52px] flex-wrap items-center gap-2 border-b border-gray-200 bg-white py-2 pl-3 pr-4 lg:sticky lg:top-0 lg:z-20 @min-[720px]:h-[52px] @min-[720px]:flex-nowrap">
    {children}
    <p title={hintTitle} className="ml-auto truncate text-xs text-gray-600 @max-[720px]:hidden">
      {hint}
    </p>
  </div>
)

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative min-w-36 shrink-0 @max-[520px]:w-full @min-[520px]:w-60">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Escape empties the field first, and only then closes the panel.
          if (event.key !== 'Escape' || !value) return
          event.preventDefault()
          onChange('')
        }}
        className="field h-9 !py-0 !pl-[38px] text-sm"
      />
    </label>
  )
}

interface ChoiceProps {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  disabled?: boolean
  className?: string
}

export function Choice({ label, value, onChange, children, disabled, className }: ChoiceProps) {
  return (
    <span className="relative inline-flex max-w-full">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn('h-9 max-w-full cursor-pointer appearance-none truncate rounded-lg border border-gray-300 bg-white pl-3 pr-8 text-sm font-medium text-gray-900 transition-colors [field-sizing:content] hover:border-brand-300', className)}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-600" />
    </span>
  )
}

/** The names of the columns. Each row says its own values in words, so a screen reader gets none of these. */
export const ListHead = ({ columns, className }: { columns: ReactNode; className: string }) => (
  <div aria-hidden="true" className={cn('grid h-8 items-center border-b border-gray-200 bg-gray-100 pl-[19px] pr-[13px] text-xs font-medium text-gray-600 lg:sticky lg:top-[52px] lg:z-10 @max-[520px]:hidden', className)}>
    {columns}
  </div>
)

/** The name in a row, and the way to the panel for the keyboard: Enter opens it, and once more goes into it. */
export function RowName({ id, isChosen, title, className, children }: { id: string; isChosen: boolean; title: string; className?: string; children: ReactNode }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !isChosen) return
    event.preventDefault()
    document.getElementById(PANEL_TITLE_ID)?.focus()
  }
  return (
    <button type="button" data-row={id} aria-current={isChosen || undefined} title={title} onKeyDown={onKeyDown} className={cn('flex min-w-0 max-w-full scroll-mt-24 rounded text-left focus-visible:-outline-offset-1', className)}>
      {children}
    </button>
  )
}
