import { useEffect, useRef, useState } from 'react'
import { SoftTag } from '@/components/ui/SoftTag'
import type { ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { howManyFit } from './projectList'

/** More never fit on a card. */
const MOST_LABELS = 16
/** Even the first of several labels leaves room for "12 more" in a narrow row. */
const LEAVES_ROOM = 'max-w-[min(8rem,calc(100%-3.75rem))]'

/** As many labels as fit in one row. The others are laid out unseen behind them, so that their widths are known when the row grows. */
export function ProjectLabels({ labels, className }: { labels: ProjectOverview['labels']; className?: string }) {
  const row = useRef<HTMLUListElement>(null)
  const [fitting, setFitting] = useState(0)
  const candidates = labels.slice(0, MOST_LABELS)

  useEffect(() => {
    const list = row.current!
    const tags = [...list.querySelectorAll<HTMLElement>('[data-label]')]
    // Also called once at the start, and again when the font has loaded.
    const observer = new ResizeObserver(() => setFitting(howManyFit(tags.map((tag) => tag.offsetWidth), list.clientWidth, labels.length)))
    for (const element of [list, ...tags]) observer.observe(element)
    return () => observer.disconnect()
  }, [labels])

  // One list with keys: an element that comes into view must stay the one that is being measured.
  const items = candidates.map(({ id, name, color }, index) => (
    <li key={id} data-label={id} className={cn('flex shrink-0', labels.length > 1 ? LEAVES_ROOM : 'max-w-32', index >= fitting && 'invisible')}>
      <SoftTag name={name} color={color} />
    </li>
  ))
  if (fitting > 0 && fitting < labels.length) {
    items.splice(
      fitting,
      0,
      <li key="more" className="flex h-5 shrink-0 items-center text-[11px] font-medium tabular-nums text-gray-600">
        {labels.length - fitting} more
      </li>
    )
  }
  return (
    <ul ref={row} aria-label="Labels" className={cn('flex gap-[5px] overflow-hidden', className)}>
      {items}
    </ul>
  )
}
