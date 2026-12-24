// The Files page
export { BreadcrumbNav } from './components/BreadcrumbNav'
export { FileGallery } from './components/FileGallery'
export { FolderTree } from './components/FolderTree'
export { NewFolderModal } from './components/NewFolderModal'
export { SelectionBar } from './components/SelectionBar'
export { UploadModal } from './components/upload/UploadModal'

// Parts for other pages
export { FileExplorer } from './components/FileExplorer'
export { DropZone } from './components/upload/DropZone'

// Hooks
export { useDirectoryContents, fileTreeKeys, removeFromListings } from './hooks/useFileTree'
export { useSelectionActions } from './hooks/useSelectionActions'

// Uploading
export { uploadImages, type UploadProgress, type UploadResult } from './utils/uploadImages'

// Selection
export { useFileSelectionStore } from './stores/fileSelectionStore'
export { isChosen } from './utils/selection'

// API
export { shareApi } from './api/share'

// Types
export type { FileType, FileItem, DirectoryListResponse, SelectionState, UploadFailure, UploadResponse, ImageInfo, FileExplorerProps } from './types'
