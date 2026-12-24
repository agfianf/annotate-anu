// File system types
export type FileType = 'file' | 'directory'

export interface FileItem {
  name: string
  path: string
  type: FileType
  size?: number
  mimeType?: string
  modifiedAt?: string
  childrenCount?: number
}

export interface DirectoryListResponse {
  path: string
  items: FileItem[]
  totalCount: number
  hasMore: boolean
}

// Selection types
export type SelectionState = 'none' | 'partial' | 'full'

// Upload types
export interface UploadFailure {
  filename: string
  reason: string
}

export interface UploadResponse {
  uploaded: string[]
  failed: UploadFailure[]
  totalUploaded: number
  totalFailed: number
}

// Image info
export interface ImageInfo {
  path: string
  width: number
  height: number
  size: number
  mimeType: string
}

// Component props
export interface FileExplorerProps {
  className?: string
}
