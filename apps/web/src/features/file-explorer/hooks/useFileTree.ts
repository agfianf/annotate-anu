import { useCallback } from 'react'
import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { shareApi } from '../api/share'
import type { FileItem } from '../types'

// Query keys factory
export const fileTreeKeys = {
  all: ['fileTree'] as const,
  directory: (path: string) => [...fileTreeKeys.all, 'directory', path] as const,
}

/** What a folder holds. Others work in the same folders, so a listing is only trusted for a moment and asked for again when the folder is opened. */
export const directoryQuery = (path: string) =>
  queryOptions({
    queryKey: fileTreeKeys.directory(path),
    queryFn: () => shareApi.listDirectory(path),
    staleTime: 10_000,
  })

/**
 * Hook to fetch directory contents with lazy loading
 */
export function useDirectoryContents(path: string, options?: { enabled?: boolean }) {
  return useQuery({ ...directoryQuery(path), enabled: options?.enabled ?? true })
}

/** Takes deleted files and folders out of the listings at once, before the server has listed them again. */
export function removeFromListings(queryClient: QueryClient, paths: readonly string[]) {
  const gone = new Set(paths)
  queryClient.setQueriesData<Awaited<ReturnType<typeof shareApi.listDirectory>>>(
    { queryKey: [...fileTreeKeys.all, 'directory'] },
    (listing) => listing && { ...listing, items: listing.items.filter(({ path }) => !gone.has(path)) }
  )
}

/** Width, height and kind of one image. The listing leaves them out, because the server has to open the file for them. */
export function useImageInfo({ path, modifiedAt }: FileItem) {
  return useQuery({
    queryKey: [...fileTreeKeys.all, 'info', path, modifiedAt],
    queryFn: () => shareApi.getImageInfo(path),
    staleTime: Infinity,
    retry: false,
  })
}

/**
 * Hook to prefetch directory on hover
 */
export function usePrefetchDirectory() {
  const queryClient = useQueryClient()

  return useCallback(
    (path: string) => {
      // Prefetch after 300ms hover
      const timeoutId = setTimeout(() => void queryClient.prefetchQuery(directoryQuery(path)), 300)
      return () => clearTimeout(timeoutId)
    },
    [queryClient]
  )
}
