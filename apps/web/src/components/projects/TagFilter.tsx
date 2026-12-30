import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { isSameTag } from './projectList'

/** More only when asked for, so that many tags do not push the projects away. */
const AT_FIRST = 12

interface TagFilterProps {
  /** With how many of the projects shown now have each. */
  tags: { tag: string; count: number }[]
  chosen: string[]
  onChange: (tags: string[]) => void
}

/** The tags in use, as switches. With several on, a project needs all of them. */
export function TagFilter({ tags, chosen, onChange }: TagFilterProps) {
  const [showsAll, setShowsAll] = useState(false)
  const isChosen = (tag: string) => chosen.some((other) => isSameTag(other, tag))
  // A chosen one stays in sight, wherever it stands
  const shown = showsAll ? tags : tags.filter(({ tag }, index) => index < AT_FIRST || isChosen(tag))
  return (
    // The bar around it stays in sight, so many tags scroll in here instead of covering the projects
    <div role="group" aria-label="Filter by tag" className={cn('flex basis-full flex-wrap items-center gap-1.5 px-1 pb-0.5', showsAll && 'max-h-[min(11rem,30dvh)] overflow-y-auto overscroll-contain py-1')}>
      {shown.map(({ tag, count }) => (
        <button
          key={tag}
          type="button"
          aria-pressed={isChosen(tag)}
          onClick={() => onChange(isChosen(tag) ? chosen.filter((other) => !isSameTag(other, tag)) : [...chosen, tag])}
          disabled={count === 0 && !isChosen(tag)}
          className={cn(
            'flex h-7 max-w-52 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors disabled:opacity-45',
            isChosen(tag) ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-gray-300 bg-white text-gray-700 enabled:hover:border-brand-400 enabled:hover:text-gray-900'
          )}
        >
          <span className="truncate">{tag}</span>
          <span className="text-xs tabular-nums opacity-75">{count}</span>
        </button>
      ))}
      {tags.length > AT_FIRST && (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-[13px]" onClick={() => setShowsAll(!showsAll)}>
          {showsAll ? 'Fewer tags' : `${tags.length - shown.length} more`}
        </Button>
      )}
      {chosen.length > 0 && (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-[13px] text-brand-700" onClick={() => onChange([])}>
          Clear
        </Button>
      )}
    </div>
  )
}
