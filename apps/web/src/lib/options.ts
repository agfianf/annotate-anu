import type { ReactNode } from 'react'

/** One row of a list to choose from. */
export interface Option {
  value: string
  name: string
  /** On the right, a word or a number. The search does not look at it. */
  detail?: string
  /** In a second line, for what is long: an address, a path. */
  note?: string
  /** The square in front of a label or a tag. */
  color?: string
  /** In front of the name instead: the circle of a person, the dot of a status. */
  mark?: ReactNode
  /** The number key that chooses it. */
  shortcut?: string
  isDisabled?: boolean
  /** Stays whatever is searched for, below the others. */
  isAlways?: boolean
  hasLine?: boolean
}

/** Labels or tags as rows, with their colour in front. */
export const colouredOptions = (items: readonly { id: string; name: string; color?: string }[]): Option[] => items.map(({ id, name, color }) => ({ value: id, name, color }))

/** Lists this long have a search. */
export const LONG_LIST = 8

/** Where a key leads to. `undefined` when it leads nowhere. Home and End belong to the text while there is a search. */
export function nextRow(key: string, from: number, count: number, usable: (row: number) => boolean, hasEnds: boolean): number | undefined {
  if (count === 0) return undefined
  const go = (start: number, step: 1 | -1, isRound: boolean) => {
    for (let i = 0; i < count; i++) {
      const row = start + i * step
      if (!isRound && (row < 0 || row >= count)) return undefined
      const at = ((row % count) + count) % count
      if (usable(at)) return at
    }
    return undefined
  }
  if (key === 'ArrowDown') return go(from + 1, 1, true)
  if (key === 'ArrowUp') return go(from < 0 ? count - 1 : from - 1, -1, true)
  if (key === 'PageDown') return go(Math.min(count - 1, from + LONG_LIST), -1, false)
  if (key === 'PageUp') return go(Math.max(0, from - LONG_LIST), 1, false)
  if (!hasEnds) return undefined
  if (key === 'Home') return go(0, 1, false)
  if (key === 'End') return go(count - 1, -1, false)
  return undefined
}

/** The next name that begins with what was typed. The same letter again goes on to the one after it, as in the lists of the browser. */
export function rowStartingWith(names: readonly string[], typed: string, from: number, usable: (row: number) => boolean): number | undefined {
  const isRepeated = typed.length > 1 && [...typed].every((letter) => letter === typed[0])
  const text = isRepeated ? typed[0] : typed
  // One letter moves on from here, more letters may still mean this one
  const start = text.length === 1 ? from + 1 : Math.max(0, from)
  for (let i = 0; i < names.length; i++) {
    const row = (start + i) % names.length
    if (usable(row) && names[row].toLowerCase().startsWith(text)) return row
  }
  return undefined
}
