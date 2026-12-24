// Components
export { FileExplorer } from './components/FileExplorer'
export { FileTree } from './components/FileTree'
export { FileTreeNode } from './components/FileTreeNode'
export { SelectionCheckbox } from './components/SelectionCheckbox'
export { BreadcrumbNav } from './components/BreadcrumbNav'
export { FileExplorerToolbar } from './components/FileExplorerToolbar'
export { UploadModal } from './components/upload/UploadModal'
export { DropZone } from './components/upload/DropZone'

// Hooks
export {
  useDirectoryContents,
  usePrefetchDirectory,
  fileTreeKeys,
} from './hooks/useFileTree'

// Uploading
export { uploadImages, type UploadProgress, type UploadResult } from './utils/uploadImages'

// Store
export { useFileSelectionStore } from './stores/fileSelectionStore'

// API
export { shareApi } from './api/share'

// Types
export type {
  FileType,
  FileItem,
  DirectoryListResponse,
  TreeNode,
  SelectionState,
  FileSelection,
  UploadFailure,
  UploadResponse,
  ImageInfo,
  FileExplorerProps,
  FileTreeNodeProps,
} from './types'
