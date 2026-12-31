/** What the lists of labels and of members have in common. */

import { useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PROJECT_ACTIONS_ID } from '@/components/projectActions'
import { ChevronDown } from '@/components/ui/icons'
import { cn } from '@/lib/utils'
import { listBarClass, onRowArrow, PANEL_TITLE_ID } from './rows'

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
export const ListBar = ({ children, hint, hintTitle }: { children: ReactNode; hint?: string; hintTitle?: string }) => (
  <div className={cn(listBarClass, '@min-[720px]:h-[52px] @min-[720px]:flex-nowrap')}>
    {children}
    {hint && (
      <p title={hintTitle} className="ml-auto truncate text-xs text-gray-600 @max-[720px]:hidden">
        {hint}
      </p>
    )}
  </div>
)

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
        className={cn('h-9 max-w-full cursor-pointer appearance-none truncate rounded-(--kept-lg,2px) border border-(--control-line) bg-white pl-3 pr-8 text-sm font-medium quiet:font-normal text-gray-900 transition-colors [field-sizing:content] hover:border-brand-300', className)}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-600" />
    </span>
  )
}

/** The names of the columns. Each row says its own values in words, so a screen reader gets none of these. */
export const ListHead = ({ columns, className }: { columns: ReactNode; className: string }) => (
  <div aria-hidden="true" className={cn('type-column grid h-10 items-center border-b border-rule bg-band pl-4 pr-[13px] text-gray-600 sm:pl-6 sm:pr-[21px] lg:sticky lg:top-[52px] lg:z-10 @max-[520px]:hidden', className)}>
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
    <button type="button" data-row={id} aria-current={isChosen || undefined} title={title} onKeyDown={onKeyDown} className={cn('flex min-w-0 max-w-full scroll-mt-24 rounded-xs text-left focus-visible:-outline-offset-1', className)}>
      {children}
    </button>
  )
}
