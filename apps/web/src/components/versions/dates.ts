const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** "just now", "Today 09:15", "18 Dec", and with the year once it is another one. */
export function shortDate(moment: string): string {
  const date = new Date(moment)
  const now = new Date()
  if (now.getTime() - date.getTime() < 60_000) return 'just now'
  if (isSameDay(date, now)) return `today ${timeOf(date)}`
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

const timeOf = (date: Date) => date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

export function exactDate(moment: string): string {
  const date = new Date(moment)
  const time = timeOf(date)
  return isSameDay(date, new Date()) ? `today at ${time}` : `${shortDate(moment)} at ${time}`
}

/** At the start of a sentence. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
