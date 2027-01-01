import type { Tool } from '../types/annotations'

export type Shortcut =
  | Exclude<Tool, 'point'>
  | 'newShape' | 'delete' | 'next' | 'previous' | 'undo' | 'redo' | 'zoomIn' | 'zoomOut' | 'fit' | 'help' | 'sidebar'
  | 'accept' | 'reject' | 'highlight' | 'zoomToSelection' | 'nextEmpty' | 'nextSuggested'
  | 'overlaps' | 'nextOverlap' | 'previousOverlap'

const PLAIN: Record<string, Shortcut | undefined> = {
  v: 'select', r: 'rectangle', p: 'polygon', g: 'magic',
  n: 'newShape', delete: 'delete', backspace: 'delete', f: 'next', d: 'previous',
  a: 'accept', x: 'reject', h: 'highlight', z: 'zoomToSelection',
  o: 'overlaps', ']': 'nextOverlap', '[': 'previousOverlap',
}
const WITH_SHIFT: Record<string, Shortcut | undefined> = { f: 'nextEmpty', a: 'nextSuggested' }
/** Whatever else is held: on many keyboards these need Shift, and with Ctrl they would zoom the whole page. */
const ANYHOW: Record<string, Shortcut | undefined> = { '+': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut', '?': 'help' }
const WITH_CTRL: Record<string, Shortcut | undefined> = { z: 'undo', y: 'redo', b: 'sidebar', '0': 'fit' }

/** What a key press asks for on the annotation page. A number is the position of a label, counted from 0. */
export function shortcutFor({ key, ctrlKey, metaKey, shiftKey, altKey }: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): Shortcut | number | null {
  if (altKey) return null
  const name = key.toLowerCase()
  if (ANYHOW[name]) return ANYHOW[name]
  if (ctrlKey || metaKey) {
    if (shiftKey) return name === 'z' ? 'redo' : null
    return WITH_CTRL[name] ?? null
  }
  if (shiftKey) return WITH_SHIFT[name] ?? null
  if (name === '0') return 'fit'
  if (/^[1-9]$/.test(name)) return Number(name) - 1
  return PLAIN[name] ?? null
}

const WITHOUT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file'])

/** Whether keys belong to the focused field, because it takes text or, like a dropdown, is searched by typing. */
export function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !WITHOUT_TEXT.has(target.type)
  return target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
}

export const isDialogOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
