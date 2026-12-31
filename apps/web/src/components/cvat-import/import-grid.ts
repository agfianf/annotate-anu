import { cn } from '@/lib/utils'

/** The columns of the projects in an import. The pictures have one while something is at work. */
export const importGrid = (isLive: boolean) =>
  cn(
    'grid grid-cols-[minmax(0,1fr)_88px] gap-x-6 gap-y-1',
    isLive ? 'md:grid-cols-[minmax(0,1fr)_160px_160px_96px_88px] lg:grid-cols-[minmax(0,1fr)_160px_260px_96px_88px]' : 'md:grid-cols-[minmax(0,1fr)_160px_96px_88px]'
  )
