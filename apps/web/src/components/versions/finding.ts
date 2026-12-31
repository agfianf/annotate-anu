import type { GroupCounts } from '@/lib/dataset-versions-client'

/** How the images of two versions differ, as one sentence: "60 new images, 36 changed, 3 gone". Only the first number says of what. */
export function imagesFinding(counts: GroupCounts): string {
  const parts: string[] = []
  const add = (count: number, before: string, after: string) => {
    if (count === 0) return
    const images = parts.length > 0 ? '' : count === 1 ? ' image' : ' images'
    parts.push(`${count.toLocaleString()}${before}${images}${after}`)
  }
  add(counts.new, ' new', '')
  add(counts.changed, '', ' changed')
  add(counts.gone, '', ' gone')
  return parts.join(', ') || 'Nothing has changed'
}
