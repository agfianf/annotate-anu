import type { FileItem } from '../types'
import { FileTreeNode } from './FileTreeNode'

interface FileTreeProps {
  items: FileItem[]
  /** Folders with something chosen in them. */
  around: ReadonlySet<string>
  onToggleExpand: (path: string) => void
  onNavigate: (path: string) => void
  onMouseEnterFolder: (path: string) => () => void
}

export function FileTree({ items, ...props }: FileTreeProps) {
  return (
    <div className="py-1">
      {items.map((item) => (
        <FileTreeNode key={item.path} item={item} depth={0} {...props} />
      ))}
    </div>
  )
}
