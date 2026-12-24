import { useEffect, useRef, useState } from 'react'
import { Images } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { SoftTag } from '@/components/ui/SoftTag'
import type { PreviewPicture, ProjectOverview } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { howManyFit } from './projectList'

/** One picture fills the cover, two share it, and with three the first one is the large one. */
const LAYOUTS = ['', 'grid-cols-1', 'grid-cols-2', 'grid-cols-[2fr_1fr] grid-rows-2 *:first:row-span-2']

const LOADING = [undefined, undefined, undefined]

interface ProjectCoverProps {
  /** Undefined while they load, empty when there are none. */
  pictures: PreviewPicture[] | undefined
  labels: ProjectOverview['labels']
  /** The number of images in the project, when it is known. */
  imageCount: number | undefined
  /** Far from the window it stays a plain ground of the same size. */
  isNear: boolean
  isArchived: boolean
  className?: string
}

/** The top of a card: a few of the project's own pictures, and its labels on them. */
export function ProjectCover({ pictures, labels, imageCount, isNear, isArchived, className }: ProjectCoverProps) {
  const isEmpty = pictures?.length === 0 || (!pictures && imageCount === 0)
  const shown = pictures ?? LOADING
  return (
    <div className={cn('relative aspect-[444/226] border-b border-gray-200', isEmpty ? 'bg-gray-100' : 'bg-gray-200', className)}>
      {/* The card says in words what is worth knowing: file names would only get in the way. */}
      <div aria-hidden="true">
        {isEmpty ? (
          <Images className="absolute inset-0 m-auto size-7 text-gray-300" />
        ) : (
          isNear && (
            <div className={cn('absolute inset-0 grid gap-0.5 bg-white', LAYOUTS[shown.length], isArchived && 'opacity-60 grayscale')}>
              {shown.map((picture, index) => (
                <Preview key={index} picture={picture} size={index === 0 || shown.length < 3 ? '2x' : '1x'} />
              ))}
            </div>
          )
        )}
        {!!imageCount && (
          <span className="absolute right-1.5 top-1.5 flex h-[18px] items-center rounded-full bg-primary px-2 text-[11px] font-semibold tabular-nums text-white">{imageCount.toLocaleString()}</span>
        )}
      </div>
      {isArchived && <span className="absolute left-1.5 top-1.5 flex h-5 items-center rounded bg-white px-1.5 text-[11px] font-medium text-gray-800 shadow-sm">Archived</span>}
      {isNear && labels.length > 0 && <CoverLabels labels={labels} />}
    </div>
  )
}

/** More never fit on a cover. */
const MOST_LABELS = 16

/** As many labels as fit in one row. The others are laid out unseen behind them, so that their widths are known when the row grows. */
function CoverLabels({ labels }: { labels: ProjectOverview['labels'] }) {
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
    <li key={id} data-label={id} className={cn('flex max-w-40 shrink-0', index >= fitting && 'invisible')}>
      <SoftTag name={name} color={color} />
    </li>
  ))
  if (fitting > 0 && fitting < labels.length) {
    items.splice(
      fitting,
      0,
      <li key="more" className="flex h-5 shrink-0 items-center rounded bg-white px-1.5 text-[11px] font-medium tabular-nums text-gray-700">
        {labels.length - fitting} more
      </li>
    )
  }
  return (
    <ul ref={row} aria-label="Labels" className="absolute inset-x-1.5 bottom-1.5 flex gap-[5px] overflow-hidden">
      {items}
    </ul>
  )
}
