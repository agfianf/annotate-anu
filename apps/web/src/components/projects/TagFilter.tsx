import { useState } from 'react'
import { cn } from '@/lib/utils'
import { isSameTag } from './projectList'

/** More only when asked for, so that many tags do not fill the menu. */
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
    <div>
      <p aria-hidden="true" className="mb-1.5 text-sm font-medium text-gray-800">
        Tags
      </p>
      <div role="group" aria-label="Filter by tag" className={cn('flex flex-wrap gap-1.5', showsAll && 'max-h-[min(11rem,30dvh)] overflow-y-auto overscroll-contain')}>
        {shown.map(({ tag, count }) => (
          <button
            key={tag}
            type="button"
            aria-pressed={isChosen(tag)}
            onClick={() => onChange(isChosen(tag) ? chosen.filter((other) => !isSameTag(other, tag)) : [...chosen, tag])}
            disabled={count === 0 && !isChosen(tag)}
            className={cn(
              'flex h-7 max-w-full items-center gap-1.5 rounded-xs border px-2 text-sm transition-colors focus-visible:-outline-offset-2 disabled:opacity-45',
              isChosen(tag) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-rule bg-white text-gray-700 enabled:hover:border-brand-500 enabled:hover:text-gray-900'
            )}
          >
            <span className="truncate">{tag}</span>
            <span className="type-figure opacity-75">{count}</span>
          </button>
        ))}
      </div>
      {tags.length > AT_FIRST && (
        <button type="button" onClick={() => setShowsAll(!showsAll)} className="mt-2 rounded-xs text-sm font-medium text-brand-700 hover:underline">
          {showsAll ? 'Fewer tags' : `${tags.length - shown.length} more`}
        </button>
      )}
    </div>
  )
}
