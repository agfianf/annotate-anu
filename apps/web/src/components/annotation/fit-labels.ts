/**
 * Which labels are buttons in the bar, as positions in the list: all of them, or the first ones that leave room for the button to the others. The label in use is always one of them. When not even that one has room beside the button to the others, the result is empty, and one button has to do for both.
 */
export function fitLabels(widths: readonly number[], inUse: number, room: number, gap: number, more: number): number[] {
  const all = widths.map((_, i) => i)
  if (widths.reduce((sum, width) => sum + width + gap, -gap) <= room) return all
  let left = room - more - (inUse < 0 ? 0 : widths[inUse] + gap)
  if (left < 0) return []
  const end = all.findIndex(i => i !== inUse && (left -= widths[i] + gap) < 0)
  const first = end < 0 ? all : all.slice(0, end)
  return inUse < 0 || first.includes(inUse) ? first : [...first, inUse]
}
