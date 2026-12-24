import { useEffect, useState } from 'react'

/**
 * Types one word after the other, as a person would. `asked` is the word once it is complete, and nothing while it
 * changes. When it stops, it stops at a complete word.
 */
export function useTyping(words: readonly string[], running: boolean) {
  const [turn, setTurn] = useState(0)
  const [length, setLength] = useState(words[0].length)
  const [leaving, setLeaving] = useState(false)
  const word = words[turn % words.length]

  useEffect(() => {
    if (!running) return
    const isWhole = length === word.length
    const wait = leaving ? (length ? 38 : 260) : isWhole ? 4200 : 85
    const next = setTimeout(() => {
      if (leaving && length) setLength(length - 1)
      else if (leaving) {
        setLeaving(false)
        setTurn(turn + 1)
        setLength(1)
      } else if (isWhole) setLeaving(true)
      else setLength(length + 1)
    }, wait)
    return () => clearTimeout(next)
  }, [running, word, length, leaving, turn])

  const isWhole = !running || (length === word.length && !leaving)
  return { text: running ? word.slice(0, length) : word, asked: isWhole ? word : null }
}
