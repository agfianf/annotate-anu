import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Trash2, X } from '@/components/ui/icons'
import { plural } from '@/lib/format'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import { getParentPath } from '../utils/pathUtils'

interface SelectionBarProps {
  onDelete: () => void
  onClear: () => void
}

/** How many are chosen, also in folders that are not open, and what can be done with them. */
export function SelectionBar({ onDelete, onClear }: SelectionBarProps) {
  const { selection, currentPath } = useFileSelectionStore()
  const { folders, images, elsewhere } = useMemo(() => {
    const images = [...selection].filter(([, type]) => type !== 'directory')
    return { folders: selection.size - images.length, images: images.length, elsewhere: images.filter(([path]) => getParentPath(path) !== currentPath).length }
  }, [selection, currentPath])

  const chosen = folders === 0 ? images.toLocaleString() : [plural(folders, 'folder'), ...(images > 0 ? [plural(images, 'image')] : [])].join(' and ')
  return (
    // Above the list of folders, which covers the images below 1024 px.
    <div className="pointer-events-none absolute inset-x-2 bottom-4 z-30 flex justify-center">
      {/* Kept while nothing is chosen, so that a screen reader hears the first one as well. */}
      <p aria-live="polite" className="sr-only">
        {selection.size > 0 && `${chosen} selected`}
      </p>
      {selection.size > 0 && (
        <div role="group" aria-label="Selection" className="pointer-events-auto flex max-w-full items-center gap-1 rounded-(--kept-xl,2px) bg-primary p-[7px] pl-4 text-sm text-primary-foreground shadow-lg">
          <p className="mr-2 min-w-0 leading-tight">
            <span className="font-semibold tabular-nums">{chosen} selected</span>
            {elsewhere > 0 && <span className="block text-xs tabular-nums text-gray-300 dark:text-primary-foreground/70">{elsewhere.toLocaleString()} in other folders</span>}
          </p>
          <Button variant="outline" size="sm" className="h-8 border-primary-foreground/25 bg-transparent text-[13px] text-primary-foreground hover:border-primary-foreground/50 hover:bg-primary-foreground/10 hover:text-primary-foreground" onClick={onDelete}>
            <Trash2 />
            Delete
          </Button>
          <Button variant="ghost" size="icon" className="size-8 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground" onClick={onClear} aria-label="Clear the selection" title="Clear the selection">
            <X />
          </Button>
        </div>
      )}
    </div>
  )
}
