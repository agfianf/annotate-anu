import { memo, useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, File, Folder, FolderOpen, Image } from '@/components/ui/icons'
import { plural } from '@/lib/format'
import { useDirectoryContents } from '../hooks/useFileTree'
import { useSelectionActions } from '../hooks/useSelectionActions'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem, SelectionState } from '../types'
import { formatFileSize } from '../utils/format'
import { isChosen } from '../utils/selection'
import { SelectionCheckbox } from './SelectionCheckbox'

interface FileTreeNodeProps {
  item: FileItem
  depth: number
  /** Folders with something chosen in them. */
  around: ReadonlySet<string>
  onToggleExpand: (path: string) => void
  onNavigate: (path: string) => void
  onMouseEnterFolder: (path: string) => () => void
}

// Rows that are not in sight are skipped by the browser, for folders with thousands of files.
const rowClass = 'flex h-8 items-center px-2 cursor-pointer transition-colors hover:bg-brand-50/60 [content-visibility:auto] [contain-intrinsic-size:auto_2rem]'
const indent = (depth: number) => ({ paddingLeft: depth * 20 + 8 })

function Note({ children }: { children: ReactNode }) {
  return <span className="mx-2 shrink-0 text-xs tabular-nums text-gray-600">{children}</span>
}

const FileNode = memo(function FileNode({ item, depth }: { item: FileItem; depth: number }) {
  const isSelected = useFileSelectionStore(({ selection }) => isChosen(selection, item.path))
  const { toggle } = useSelectionActions()
  const Icon = item.mimeType?.startsWith('image/') ? Image : File

  // A file has nothing to open, so a click anywhere on its row selects it.
  return (
    <div className={rowClass} style={indent(depth)} onClick={() => toggle(item)}>
      <SelectionCheckbox state={isSelected ? 'full' : 'none'} onChange={() => toggle(item)} className="ml-6 mr-2.5" label={`Select ${item.name}`} />
      <Icon className="mr-2 size-4 shrink-0 text-gray-500" />
      <span title={item.name} className="min-w-0 flex-1 truncate text-sm text-gray-900">
        {item.name}
      </span>
      {item.size !== undefined && <Note>{formatFileSize(item.size)}</Note>}
    </div>
  )
})

function FolderNode({ item, depth, around, onToggleExpand, onNavigate, onMouseEnterFolder }: FileTreeNodeProps) {
  const isExpanded = useFileSelectionStore(({ expandedPaths }) => expandedPaths.has(item.path))
  const isSelected = useFileSelectionStore(({ selection }) => isChosen(selection, item.path))
  const { toggle } = useSelectionActions()
  const { data: children, isLoading } = useDirectoryContents(item.path, { enabled: isExpanded })

  const stopPrefetch = useRef<(() => void) | null>(null)
  useEffect(() => () => stopPrefetch.current?.(), [])

  const state: SelectionState = isSelected ? 'full' : around.has(item.path) ? 'partial' : 'none'
  const Icon = isExpanded ? FolderOpen : Folder
  const Chevron = isExpanded ? ChevronDown : ChevronRight

  return (
    <>
      <div
        className={rowClass}
        style={indent(depth)}
        onClick={() => onToggleExpand(item.path)}
        onDoubleClick={() => onNavigate(item.path)}
        onMouseEnter={() => {
          stopPrefetch.current = onMouseEnterFolder(item.path)
        }}
        onMouseLeave={() => stopPrefetch.current?.()}
      >
        <span className="mr-1 grid size-5 shrink-0 place-items-center">
          {isLoading ? (
            <span className="size-3 animate-spin rounded-full border border-gray-400 border-t-transparent motion-reduce:animate-none" />
          ) : (
            <Chevron className="size-4 text-gray-500" />
          )}
        </span>
        <SelectionCheckbox state={state} onChange={() => toggle(item)} className="mr-2.5" label={`Select ${item.name}`} />
        <Icon className="mr-2 size-4 shrink-0 text-brand-600" />
        {/* The button that keyboards and screen readers open the folder with */}
        <button type="button" title={item.name} aria-expanded={isExpanded} className="min-w-0 flex-1 truncate rounded text-left text-sm text-gray-900">
          {item.name}
        </button>
        {item.childrenCount !== undefined && <Note>{plural(item.childrenCount, 'item')}</Note>}
      </div>
      {isExpanded &&
        children?.items.map((child) => (
          <FileTreeNode key={child.path} item={child} depth={depth + 1} around={around} onToggleExpand={onToggleExpand} onNavigate={onNavigate} onMouseEnterFolder={onMouseEnterFolder} />
        ))}
    </>
  )
}

export function FileTreeNode(props: FileTreeNodeProps) {
  return props.item.type === 'directory' ? <FolderNode {...props} /> : <FileNode item={props.item} depth={props.depth} />
}
