export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** "image/jpg", which is what the server makes of a .jpg file, and "image/jpeg" are both JPEG. */
export const formatImageType = (mimeType: string) => mimeType.replace(/^image\//, '').replace(/^jpg$/, 'jpeg').toUpperCase()
