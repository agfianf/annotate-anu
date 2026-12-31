/** The rows of the configuration: their look, and the mouse and keyboard on them. Each holds one element with `data-row`: the name, which takes the focus. */

import type { KeyboardEvent, MouseEvent } from 'react'
import { cn } from '@/lib/utils'

/** The id of the heading of the panel, which takes the focus. */
export const PANEL_TITLE_ID = 'config-panel-title'

/** A click on a row opens its panel. A click on something in the row means only that. */
export function onRowClicked(event: MouseEvent<HTMLElement>, choose: () => void) {
  const target = event.target as HTMLElement
  // Menus and dialogs opened from a row render elsewhere, yet their clicks bubble through React to here.
  if (!event.currentTarget.contains(target)) return
  const name = event.currentTarget.querySelector<HTMLElement>('[data-row]')
  const control = target.closest('a, button, input, select, label')
  if (control && control !== name) return
  if (!control && window.getSelection()?.toString()) return
  // From here on the arrow keys go to the next row.
  name?.focus({ preventScroll: true })
  choose()
}

/** Up and down move between the rows. */
export function onRowArrow(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const names = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row]')]
  const at = names.indexOf(event.target as HTMLElement)
  if (at < 0) return
  event.preventDefault()
  names[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

const rowName = (id: string) => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)

/** Back from the panel to the row it was about, or to `otherwise` when there is none. */
export const focusRow = (id: string | undefined, otherwise?: HTMLElement | null) => ((id && rowName(id)) || otherwise)?.focus({ preventScroll: true })

/** The row next to this one, for when it is about to go away. */
export function neighbourOf(id: string): string | undefined {
  const ids = [...document.querySelectorAll<HTMLElement>('[data-row]')].map(({ dataset }) => dataset.row!)
  const at = ids.indexOf(id)
  return at < 0 ? undefined : (ids[at + 1] ?? ids[at - 1])
}

/** The bar above a list, with its search and filters. */
export const listBarClass = 'flex min-h-[52px] flex-wrap items-center gap-2 border-b border-rule bg-white px-4 py-2 sm:px-6 lg:sticky lg:top-0 lg:z-20'

export const rowClass = (isChosen: boolean) =>
  cn('cursor-pointer border-b border-l-[3px] border-b-rule pl-[13px] pr-[13px] sm:pl-[21px] sm:pr-[21px] transition-colors [content-visibility:auto]', isChosen ? 'border-l-brand-500 bg-brand-50 dark:border-l-brand-400' : 'border-l-transparent hover:bg-band')
