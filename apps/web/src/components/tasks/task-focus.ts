/** The keyboard on the rows of the list and the cards of the board. Each holds one element with `data-task`: the name, which takes the focus. */

import type { KeyboardEvent } from 'react'

/** The id of the heading of the details, which takes the focus. */
export const DETAILS_ID = 'task-details'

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
