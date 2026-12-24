/** Mouse and keyboard on the rows of the list and the cards of the board. Each holds one element with `data-task`: the name, which takes the focus. */

import type { KeyboardEvent, MouseEvent } from 'react'

/** The id of the heading of the details, which takes the focus. */
export const DETAILS_ID = 'task-details'

/** A click on a row or card opens the details, a double click the jobs. A click on something in it means only that. */
export function onTaskClicked(event: MouseEvent<HTMLElement>, choose: () => void, openJobs: () => void) {
  const target = event.target as HTMLElement
  // Menus opened from a row render elsewhere, yet their clicks bubble through React to here.
  if (!event.currentTarget.contains(target)) return
  const name = event.currentTarget.querySelector<HTMLElement>('[data-task]')
  const control = target.closest('a, button, input, select, label')
  if (control && control !== name) return
  if (!control && window.getSelection()?.toString()) return
  // From here on the arrow keys go to the next row.
  name?.focus({ preventScroll: true })
  choose()
  if (event.detail === 0) return
  // Opening the details makes the list narrower, so the second click can land on anything. The browser still counts it as one.
  window.addEventListener(
    'click',
    (next) => {
      if (next.detail !== 2) return
      next.preventDefault()
      next.stopPropagation()
      openJobs()
    },
    { capture: true, once: true }
  )
}

/** Keeps a double click from selecting the text under it. */
export const keepUnselected = (event: MouseEvent) => {
  if (event.detail > 1) event.preventDefault()
}

/** Up and down move between the tasks, in the list and on the board. */
export function onTaskArrow(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const names = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-task]')]
  const at = names.indexOf(event.target as HTMLElement)
  if (at < 0) return
  event.preventDefault()
  names[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

/** Back from the details to the task they were about. */
export const focusTask = (taskId: number) => document.querySelector<HTMLElement>(`[data-task="${taskId}"]`)?.focus({ preventScroll: true })
